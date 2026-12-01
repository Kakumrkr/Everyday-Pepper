import { randomBytes } from 'node:crypto';
import {
  ClientIdSchema,
  ImportBatchIdSchema,
  OutboxMessageIdSchema,
  ServiceIdSchema,
  StaffMemberIdSchema,
  TenantIdSchema,
  type TenantId,
} from '@pepper/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from './client.js';
import { newId } from './ids.js';
import { insertService, insertStaffMember } from './repositories/appointments.js';
import { insertBooking } from './repositories/bookings.js';
import {
  insertClientTextReply,
  insertInboundClientText,
  markClientTextSettled,
} from './repositories/client-texts.js';
import { insertClient } from './repositories/clients.js';
import { insertImportedBookings } from './repositories/imported-bookings.js';
import { insertImportBatch } from './repositories/imports.js';
import { insertOutboxMessage } from './repositories/outbox.js';
import { listWeekBookings } from './repositories/proof.js';
import {
  countRebooked,
  listEndedVisits,
  listReleases,
  listReportTexts,
  listStartedVisits,
} from './repositories/report.js';
import { createTenant } from './repositories/tenants.js';
import { withTenant, type TenantTx } from './tenant.js';
import { startTestDatabase, type TestDatabase } from './test-support.js';

// Reports' reads against real Postgres (S73, ADR-0078; AC-X-269…277): which rows fall in the
// period, written out by hand, and nothing of another business.

let database: TestDatabase;
let db: Database;
let slugs = 0;

beforeAll(async () => {
  database = await startTestDatabase({ maxConnections: 4 });
  db = database.app.db;
});

afterAll(async () => {
  await database.stop();
});

const NOW = new Date('2026-11-05T15:00:00.000Z');
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
const WINDOW = { from: daysAgo(30), to: NOW };

interface Business {
  tenant: TenantId;
  haircut: string;
  color: string;
  consult: string;
  jess: string;
  ana: string;
}

async function newBusiness(): Promise<Business> {
  slugs += 1;
  const created = await createTenant(db, {
    name: 'Juniper',
    slug: `juniper-report-${String(slugs)}`,
    timeZone: 'America/New_York',
  });
  const tenant = TenantIdSchema.parse(created.id);
  return withTenant(db, tenant, async (tx) => {
    const service = (name: string, priceFromCents: number | null) =>
      insertService(tx, {
        name,
        category: null,
        durationMinutes: 60,
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        priceFromCents,
        priceToCents: null,
        active: true,
      });
    const haircut = await service('Haircut', 4500);
    // A haircut is rebooked 14 days after (AC-X-52's interval).
    await tx.execute(sql`UPDATE services SET rebook_after_days = 14 WHERE id = ${haircut.id}`);
    const color = await service('Color', 12_000);
    const consult = await service('Consult', null);
    const staff = (displayName: string) =>
      insertStaffMember(tx, { displayName, color: '#2a7230', active: true, membershipId: null });
    return {
      tenant,
      haircut: haircut.id,
      color: color.id,
      consult: consult.id,
      jess: (await staff('Jess')).id,
      ana: (await staff('Ana')).id,
    };
  });
}

const client = async (tx: TenantTx, name: string) =>
  (await insertClient(tx, { name, email: null, phone: null, source: 'team' })).id;

interface VisitOptions {
  client: string;
  service: string;
  staff: string;
  startsAt: Date;
  status?: 'confirmed' | 'completed' | 'no_show' | 'cancelled';
  source?: 'team' | 'ai' | 'booking_page';
  /** The price booked; `null`: the service's. */
  priceFromCents?: number | null;
  createdAt?: Date;
  asked?: boolean;
  /** Asked only by the day-before reminder: 20 hours before the start. */
  askedDayBefore?: boolean;
  heldBack?: boolean;
}

/** A one-hour visit, booked `createdAt` (60 days before NOW unless given). */
async function visit(tx: TenantTx, options: VisitOptions): Promise<string> {
  const row = await insertBooking(tx, {
    clientId: ClientIdSchema.parse(options.client),
    serviceId: ServiceIdSchema.parse(options.service),
    staffMemberId: StaffMemberIdSchema.parse(options.staff),
    startsAt: options.startsAt,
    endsAt: new Date(options.startsAt.getTime() + HOUR_MS),
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    priceFromCents: options.priceFromCents === undefined ? null : options.priceFromCents,
    priceToCents: null,
    source: options.source ?? 'team',
    overridden: false,
    idempotencyKey: null,
    createdBy: null,
    manageTokenHash: null,
  });
  const status = options.status ?? 'confirmed';
  await tx.execute(sql`
    UPDATE bookings
       SET created_at = ${options.createdAt ?? daysAgo(60)},
           status = ${status},
           cancelled_at = ${status === 'cancelled' ? daysAgo(5) : null},
           confirm_asked_at = ${
             options.asked === true
               ? daysAgo(31)
               : options.askedDayBefore === true
                 ? new Date(options.startsAt.getTime() - 20 * HOUR_MS)
                 : null
           },
           confirm_held_back_at = ${options.heldBack === true ? daysAgo(31) : null}
     WHERE id = ${row.id}
  `);
  return row.id;
}

let keys = 0;
/** A release of `bookingId` done `doneDaysAgo` days before NOW. */
async function released(
  tx: TenantTx,
  bookingId: string,
  doneDaysAgo: number,
  status: 'done' | 'undone' = 'done',
) {
  keys += 1;
  await tx.execute(sql`
    INSERT INTO ai_action_executions
      (id, action, tool, outcome, idempotency_key, status, entity_type, entity_id, explanation, created_at,
       undone_at)
    VALUES (${newId()}, 'booking.release', 'release_unconfirmed_booking', 'execute',
      ${`report-test-${String(keys)}`}, ${status}, 'booking', ${bookingId},
      '{"requestMessageId":null,"steps":[],"facts":[]}'::jsonb, ${daysAgo(doneDaysAgo)},
      ${status === 'undone' ? NOW : null})
  `);
}

/** A client's text to the business, `daysBefore` days before NOW. */
async function texted(tx: TenantTx, clientId: string, daysBefore: number): Promise<string> {
  keys += 1;
  const row = await insertInboundClientText(tx, {
    clientId,
    body: 'Hi',
    provider: 'sandbox',
    eventId: `SM-report-${String(keys)}`,
    receivedAt: daysAgo(daysBefore),
  });
  if (row === undefined) throw new Error('The text was not kept');
  return row.id;
}

/** A reply to the client, `daysBefore` days before NOW, by `wordsBy`. */
async function replied(
  tx: TenantTx,
  clientId: string,
  daysBefore: number,
  wordsBy: 'member' | 'ai',
) {
  const messageId = OutboxMessageIdSchema.parse(newId());
  await insertOutboxMessage(tx, {
    id: messageId,
    type: 'sms',
    dedupeKey: `test.reply:${messageId}`,
    payload: randomBytes(16),
    availableAt: NOW,
  });
  await insertClientTextReply(tx, {
    clientId,
    body: 'Yes, we do',
    outboxMessageId: messageId,
    userId: newId(),
    feedItemId: null,
    at: daysAgo(daysBefore),
    wordsBy,
    answerFacts: wordsBy === 'ai' ? ['hours'] : null,
  });
}

/** Juniper's 30 days, the fixture every expected number below is summed from. */
async function seed(b: Business) {
  await withTenant(db, b.tenant, async (tx) => {
    const maya = await client(tx, 'Maya');
    const ravi = await client(tx, 'Ravi');
    const lena = await client(tx, 'Lena');
    const omar = await client(tx, 'Omar');
    const at = (days: number, hour = 0) => new Date(daysAgo(days).getTime() + hour * HOUR_MS);

    // Ended and went ahead: 4500 + 5000 + 12000 (the service's price) + an unpriced consult.
    await visit(tx, {
      client: maya,
      service: b.haircut,
      staff: b.jess,
      startsAt: at(10),
      status: 'completed',
      priceFromCents: 4500,
    });
    await visit(tx, {
      client: maya,
      service: b.haircut,
      staff: b.jess,
      startsAt: at(5),
      priceFromCents: 5000,
      heldBack: true,
    });
    // Booked online 6 days ago: Pepper's (the week card's rule).
    await visit(tx, {
      client: ravi,
      service: b.color,
      staff: b.jess,
      startsAt: at(3),
      source: 'booking_page',
      createdAt: daysAgo(6),
      heldBack: true,
      asked: true,
    });
    // Asked only by the day-before reminder: not an early ask.
    await visit(tx, {
      client: lena,
      service: b.consult,
      staff: b.ana,
      startsAt: at(4),
      askedDayBefore: true,
    });
    // Not revenue: cancelled; a no-show (asked early); ended before the period; still to come.
    await visit(tx, {
      client: lena,
      service: b.color,
      staff: b.ana,
      startsAt: at(2),
      status: 'cancelled',
    });
    await visit(tx, {
      client: omar,
      service: b.haircut,
      staff: b.ana,
      startsAt: at(1),
      status: 'no_show',
      asked: true,
    });
    await visit(tx, { client: omar, service: b.color, staff: b.ana, startsAt: at(40) });
    await visit(tx, { client: omar, service: b.color, staff: b.ana, startsAt: at(-1) });

    // Imported history counts as revenue (12000 at the service's price), never as a started visit.
    const batch = await insertImportBatch(tx, {
      createdByUserId: null,
      kind: 'visits',
      format: 'csv',
      preset: null,
      system: 'file:test',
      columns: [],
      problems: [],
      counts: {},
    });
    await insertImportedBookings(tx, ImportBatchIdSchema.parse(batch.id), [
      {
        id: newId(),
        clientId: ravi,
        serviceId: b.color,
        staffMemberId: b.jess,
        startsAt: at(20),
        endsAt: new Date(at(20).getTime() + HOUR_MS),
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        priceFromCents: null,
        status: 'completed',
        createdBy: null,
      },
    ]);

    // Rebooking: two haircuts whose 14 days ended in the period; one client booked again in time.
    const kai = await client(tx, 'Kai');
    const zoe = await client(tx, 'Zoe');
    await visit(tx, {
      client: kai,
      service: b.haircut,
      staff: b.jess,
      startsAt: at(40, 2),
      status: 'completed',
    });
    await visit(tx, {
      client: kai,
      service: b.haircut,
      staff: b.jess,
      startsAt: at(-3),
      createdAt: daysAgo(28),
    });
    await visit(tx, {
      client: zoe,
      service: b.haircut,
      staff: b.jess,
      startsAt: at(35),
      status: 'completed',
    });

    // Releases: refilled by Ana's later booking; not refilled (Jess's overlapping visit is
    // another staff member's); undone; before the period.
    const first = await visit(tx, {
      client: omar,
      service: b.color,
      staff: b.ana,
      startsAt: at(-2),
      status: 'cancelled',
    });
    await released(tx, first, 3);
    await visit(tx, {
      client: lena,
      service: b.color,
      staff: b.ana,
      startsAt: at(-2),
      createdAt: daysAgo(2),
    });
    const second = await visit(tx, {
      client: zoe,
      service: b.color,
      staff: b.ana,
      startsAt: at(-4),
      status: 'cancelled',
    });
    await released(tx, second, 4);
    await visit(tx, {
      client: lena,
      service: b.color,
      staff: b.jess,
      startsAt: at(-4),
      createdAt: daysAgo(1),
    });
    const undone = await visit(tx, {
      client: zoe,
      service: b.color,
      staff: b.ana,
      startsAt: at(-5),
      status: 'cancelled',
    });
    await released(tx, undone, 2, 'undone');
    const old = await visit(tx, {
      client: zoe,
      service: b.color,
      staff: b.ana,
      startsAt: at(-6),
      status: 'cancelled',
    });
    await released(tx, old, 40);

    // Texts: settled by a confirm; answered by Pepper; overtaken by the next text, then
    // answered; a member's own reply; before the period.
    expect(await markClientTextSettled(tx, await texted(tx, maya, 10), 'confirmed')).toBe(true);
    await texted(tx, ravi, 8);
    await replied(tx, ravi, 7, 'ai');
    await texted(tx, lena, 6);
    await texted(tx, lena, 5);
    await replied(tx, lena, 4, 'ai');
    await texted(tx, omar, 3);
    await replied(tx, omar, 2, 'member');
    await markClientTextSettled(tx, await texted(tx, omar, 40), 'told_staff');
  });
}

describe('the reports reads (S73, AC-X-269…277)', () => {
  it('reads the period’s rows, and nothing of another business', async () => {
    const juniper = await newBusiness();
    const other = await newBusiness();
    await seed(juniper);
    // Another business with the same fixture: Juniper's sums don't change.
    await seed(other);

    await withTenant(db, juniper.tenant, async (tx) => {
      const ended = await listEndedVisits(tx, WINDOW);
      expect(
        ended
          .map((row) => [row.serviceName, row.priceCents])
          .sort((a, b) => String(a).localeCompare(String(b))),
      ).toEqual([
        ['Color', 12_000],
        ['Color', 12_000],
        ['Consult', null],
        ['Haircut', 4500],
        ['Haircut', 5000],
      ]);

      const started = await listStartedVisits(tx, WINDOW);
      expect(started).toHaveLength(5);
      expect(started.filter((row) => row.noShow)).toEqual([
        { noShow: true, asked: true, heldBack: false },
      ]);
      expect(started.filter((row) => row.heldBack)).toHaveLength(2);
      // The day-before reminder's ask is not the early ask (AC-X-275).
      expect(started.filter((row) => row.asked)).toHaveLength(2);

      expect(await countRebooked(tx, { ...WINDOW, now: NOW })).toEqual({ part: 1, of: 2 });

      const pepper = (await listWeekBookings(tx, { ...WINDOW, regularBackDays: 14 })).filter(
        (row) => row.source === 'booking_page',
      );
      expect(pepper.map((row) => row.priceCents)).toEqual([12_000]);

      expect((await listReleases(tx, WINDOW)).map((row) => row.refilled).sort()).toEqual([
        false,
        true,
      ]);

      const texts = await listReportTexts(tx, WINDOW);
      expect(texts).toHaveLength(5);
      expect(texts.filter((text) => text.settled)).toHaveLength(3);
    });
  });

  it('keeps what a client’s text was settled as once, and never on a reply', async () => {
    const b = await newBusiness();
    await withTenant(db, b.tenant, async (tx) => {
      const maya = await client(tx, 'Maya');
      const text = await texted(tx, maya, 1);
      expect(await markClientTextSettled(tx, text, 'told_staff')).toBe(true);
      // A retried read keeps the first.
      expect(await markClientTextSettled(tx, text, 'confirmed')).toBe(false);
      const [row] = (
        await tx.execute<{ settled: string }>(
          sql`SELECT settled FROM client_texts WHERE id = ${text}`,
        )
      ).rows;
      expect(row?.settled).toBe('told_staff');
      await replied(tx, maya, 0, 'member');
      const [reply] = (
        await tx.execute<{ id: string }>(sql`SELECT id FROM client_texts WHERE direction = 'out'`)
      ).rows;
      expect(await markClientTextSettled(tx, reply?.id ?? '', 'confirmed')).toBe(false);
    });
  });
});
