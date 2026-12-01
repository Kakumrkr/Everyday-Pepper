import {
  BookingIdSchema,
  StaffMemberIdSchema,
  TenantIdSchema,
  type Client,
  type Service,
  type StaffMember,
  type TenantId,
  type UserId,
} from '@pepper/contracts';
import {
  createBusiness,
  createClient,
  ForbiddenError,
  ManualClock,
  type Actor,
} from '@pepper/core';
import {
  addMembership,
  insertBooking,
  setBookingStatus,
  withTenant,
  type Database,
} from '@pepper/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readReportIn } from './services/report.js';
import { createService } from './services/services.js';
import { createStaffMember } from './services/staff.js';
import { insertUser, startTestDatabase, type TestDatabase } from './test-support.js';

// Reports against real Postgres (S73, ADR-0078; AC-X-269…277): the period's numbers and the
// period before's equal the fixture's sums, and only owners and managers read them. The clock
// is a minute ahead of the wall clock, as rows are made now.

let database: TestDatabase;
let db: Database;
let slugs = 0;

beforeAll(async () => {
  database = await startTestDatabase();
  db = database.app.db;
});

afterAll(async () => {
  await database.stop();
});

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

interface World {
  tenantId: TenantId;
  ownerId: UserId;
  owner: Actor;
  manager: Actor;
  staff: Actor;
  haircut: Service;
  jess: StaffMember;
}

async function newWorld(): Promise<World> {
  slugs += 1;
  const ownerId = await insertUser(db, 'Ana');
  const tenant = await createBusiness(db, ownerId, {
    name: 'Juniper Hair Studio',
    slug: `juniper-report-${String(slugs)}`,
    timeZone: 'America/New_York',
  });
  const tenantId = TenantIdSchema.parse(tenant.id);
  const staffUser = await insertUser(db, 'Jess');
  const managerUser = await insertUser(db, 'Max');
  await withTenant(db, tenantId, async (tx) => {
    await addMembership(tx, { userId: staffUser, role: 'staff' });
    await addMembership(tx, { userId: managerUser, role: 'manager' });
  });
  const owner: Actor = { context: { tenantId, userId: ownerId, role: 'owner' } };
  const haircut = await createService(db, owner, {
    name: 'Haircut',
    durationMinutes: 60,
    priceFromCents: 4500,
  });
  const jess = await createStaffMember(db, owner, {
    displayName: 'Jess Park',
    userId: staffUser,
    serviceIds: [haircut.id],
  });
  return {
    tenantId,
    ownerId,
    owner,
    manager: { context: { tenantId, userId: managerUser, role: 'manager' } },
    staff: { context: { tenantId, userId: staffUser, role: 'staff' } },
    haircut,
    jess,
  };
}

/** A visit that started `daysAgo` days ago (the clock's now), with its status and price. */
async function visit(
  w: World,
  client: Client,
  daysAgo: number,
  status: 'confirmed' | 'completed' | 'no_show',
  priceFromCents: number | null,
): Promise<void> {
  const start = Date.now() - daysAgo * DAY_MS;
  await withTenant(db, w.tenantId, async (tx) => {
    const row = await insertBooking(tx, {
      clientId: client.id,
      serviceId: w.haircut.id,
      staffMemberId: StaffMemberIdSchema.parse(w.jess.id),
      startsAt: new Date(start),
      endsAt: new Date(start + HOUR_MS),
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      priceFromCents,
      priceToCents: null,
      source: 'team',
      overridden: false,
      idempotencyKey: null,
      createdBy: null,
      manageTokenHash: null,
    });
    await setBookingStatus(tx, BookingIdSchema.parse(row.id), status, new Date(start));
  });
}

const clock = () => new ManualClock(new Date(Date.now() + 60_000).toISOString());
const read = (w: World, actor: Actor, days: 7 | 30 | 90 = 30) =>
  withTenant(db, w.tenantId, (tx) => readReportIn(tx, actor, days, { clock: clock() }));

describe('Reports (AC-X-269, AC-X-270, AC-X-272, AC-X-277)', () => {
  it("equals the fixture's sums, this period and the one before", async () => {
    const w = await newWorld();
    const maria = await createClient(db, w.owner, { name: 'Maria Lopez' });
    const sam = await createClient(db, w.owner, { name: 'Sam Diaz' });
    // This period: two visits that went ahead (one at the service's 4500), a no-show.
    await visit(w, maria, 3, 'completed', 6000);
    await visit(w, sam, 10, 'confirmed', null);
    await visit(w, sam, 12, 'no_show', 4500);
    // The period before: one visit.
    await visit(w, maria, 40, 'completed', 5000);

    const report = await read(w, w.owner);
    expect(Date.parse(report.to) - Date.parse(report.from)).toBe(30 * DAY_MS);
    expect(report.current.revenue).toEqual({ cents: 10_500, visits: 2, unpriced: 0 });
    expect(report.current.noShows).toEqual({ part: 1, of: 3 });
    expect(report.current.topServices).toEqual([
      { serviceId: w.haircut.id, name: 'Haircut', visits: 2, cents: 10_500 },
    ]);
    expect(report.current.confirmAsk).toBeNull();
    expect(report.previous.revenue).toEqual({ cents: 5000, visits: 1, unpriced: 0 });
    expect(report.previous.noShows).toEqual({ part: 0, of: 1 });

    // The last 7 days hold only Maria's visit.
    const week = await read(w, w.owner, 7);
    expect(week.current.revenue).toEqual({ cents: 6000, visits: 1, unpriced: 0 });
    expect(week.previous.revenue).toEqual({ cents: 4500, visits: 1, unpriced: 0 });
  });

  it('is zeros for a new business; managers read it, staff never', async () => {
    const w = await newWorld();
    const report = await read(w, w.manager);
    expect(report.current).toEqual({
      revenue: { cents: 0, visits: 0, unpriced: 0 },
      noShows: { part: 0, of: 0 },
      rebooked: { part: 0, of: 0 },
      topServices: [],
      pepperFilled: { cents: 0, visits: 0 },
      released: { released: 0, refilled: 0 },
      confirmAsk: null,
      textsHandled: { part: 0, of: 0 },
    });
    await expect(read(w, w.staff)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
