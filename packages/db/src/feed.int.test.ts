import {
  ActionProposalIdSchema,
  DailyBriefingPayloadSchema,
  ClientIdSchema,
  FeedItemIdSchema,
  TenantIdSchema,
  type FeedItemId,
  type TenantId,
  type UserId,
} from '@pepper/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from './client.js';
import { insertStaffMember } from './repositories/appointments.js';
import { insertClient, optOutClientEmail } from './repositories/clients.js';
import {
  briefingCounts,
  claimDraftsRun,
  claimMorningRun,
  closeFeedItem,
  listDueMorningRuns,
  readBriefing,
  writeBriefings,
  type BriefingCandidate,
  linkFeedItemToProposal,
  listDraftableRebookings,
  listDueDraftRuns,
  listWaitingFeedItems,
  nudgeTargetKey,
  readDraftsDueAt,
  repointFeedItems,
  setDraftsDueAt,
  settleFeedItemsOf,
  countDismissals,
  feedOutcomeCounts,
  listDueInsightRuns,
  listOpenFeedItems,
  markInsightRun,
  readFeedSettings,
  requestInsightRun,
  startInsightRun,
  syncFeedItems,
  writeFeedSettings,
  type FeedCandidate,
} from './repositories/feed.js';
import { addMembership } from './repositories/memberships.js';
import { decideProposal, insertProposal } from './repositories/trust.js';
import { createTenant, updateCurrentTenantMailingAddress } from './repositories/tenants.js';
import { withMember, withTenant, type TenantTx } from './tenant.js';
import { insertUser, sqlState, startTestDatabase, type TestDatabase } from './test-support.js';

// The operator feed against real Postgres (ADR-0039): dedupe by key, expiry when the reason
// goes, the 30-day snooze, staff scope at the RLS level, settings, and the insights pass's run
// bookkeeping. Isolation between businesses is in isolation.int.test.ts.

let database: TestDatabase;
let db: Database;
let tenant: TenantId;
let ana: UserId; // owner
let jess: UserId; // staff, linked to the staff member Jess
let ben: UserId; // staff, linked to the staff member Ben
let jessStaff: string;
let benStaff: string;
let maria: string;

const NOW = new Date('2026-11-02T15:00:00Z');
const DAY_MS = 86_400_000;
const later = (days: number) => new Date(NOW.getTime() + days * DAY_MS);

const as = <T>(userId: UserId, work: (tx: TenantTx) => Promise<T>) =>
  withMember(db, { tenantId: tenant, userId }, work);
const asWorker = <T>(work: (tx: TenantTx) => Promise<T>) => withTenant(db, tenant, work);

function gap(staffId: string, day: string, openMinutes = 120): FeedCandidate {
  return {
    kind: 'schedule_gaps',
    subjectKey: `staff:${staffId}`,
    day,
    audienceStaffId: staffId,
    subjects: { staffMemberId: staffId, clientId: null, bookingId: null, serviceId: null },
    payload: {
      gapCount: 1,
      openMinutes,
      longestStartsAt: `${day}T15:00:00.000Z`,
      longestEndsAt: `${day}T17:00:00.000Z`,
    },
    expiresAt: new Date(`${day}T22:00:00Z`),
  };
}

function overload(staffId: string, day: string): FeedCandidate {
  return {
    kind: 'staff_overload',
    subjectKey: `staff:${staffId}`,
    day,
    audienceStaffId: null,
    subjects: { staffMemberId: staffId, clientId: null, bookingId: null, serviceId: null },
    payload: { busyDays: [day], horizonDays: 7, peakPercent: 95 },
    expiresAt: later(5),
  };
}

function rebooking(clientId: string, staffId: string): FeedCandidate {
  return {
    kind: 'rebooking_due',
    subjectKey: `client:${clientId}`,
    day: '2026-10-27',
    audienceStaffId: staffId,
    subjects: { staffMemberId: staffId, clientId, bookingId: null, serviceId: null },
    payload: {
      lastVisitAt: '2026-09-15T14:00:00.000Z',
      intervalDays: 42,
      basis: 'service',
      dueOn: '2026-10-27',
    },
    expiresAt: later(30),
  };
}

const open = async (userId?: UserId, at = NOW) =>
  (userId === undefined
    ? await asWorker((tx) => listOpenFeedItems(tx, at))
    : await as(userId, (tx) => listOpenFeedItems(tx, at))
  ).map((item) => item.dedupeKey);
const idOf = async (dedupeKey: string): Promise<FeedItemId> => {
  const items = await asWorker((tx) => listOpenFeedItems(tx, NOW, 200));
  const item = items.find((candidate) => candidate.dedupeKey === dedupeKey);
  if (item === undefined) throw new Error(`no open item ${dedupeKey}`);
  return FeedItemIdSchema.parse(item.id);
};
const sync = (candidates: FeedCandidate[], at = NOW) =>
  asWorker((tx) => syncFeedItems(tx, candidates, at));

beforeAll(async () => {
  database = await startTestDatabase();
  db = database.app.db;
  tenant = TenantIdSchema.parse(
    (await createTenant(db, { name: 'Plum', slug: 'plum-feed', timeZone: 'America/New_York' })).id,
  );
  ana = await insertUser(db, 'Ana');
  jess = await insertUser(db, 'Jess');
  ben = await insertUser(db, 'Ben');
  await asWorker(async (tx) => {
    await addMembership(tx, { userId: ana, role: 'owner' });
    const jessMembership = await addMembership(tx, { userId: jess, role: 'staff' });
    const benMembership = await addMembership(tx, { userId: ben, role: 'staff' });
    jessStaff = (
      await insertStaffMember(tx, {
        displayName: 'Jess',
        color: '#2a7230',
        active: true,
        membershipId: jessMembership.id,
      })
    ).id;
    benStaff = (
      await insertStaffMember(tx, {
        displayName: 'Ben',
        color: '#c2361b',
        active: true,
        membershipId: benMembership.id,
      })
    ).id;
    maria = (
      await insertClient(tx, { name: 'Maria Lopez', email: null, phone: null, source: 'team' })
    ).id;
  });
});

afterAll(async () => {
  await database.stop();
});

describe('syncFeedItems', () => {
  it('adds new items once: a re-run with the same candidates changes nothing', async () => {
    const candidates = [gap(jessStaff, '2026-11-03'), overload(benStaff, '2026-11-04')];
    expect(await sync(candidates)).toEqual({ created: 2, updated: 0, expired: 0, snoozed: 0 });
    expect(await sync(candidates)).toEqual({ created: 0, updated: 0, expired: 0, snoozed: 0 });
    expect(await open()).toEqual(
      expect.arrayContaining([
        `schedule_gaps:staff:${jessStaff}:2026-11-03`,
        `staff_overload:staff:${benStaff}:2026-11-04`,
      ]),
    );
  });

  it('updates an item whose numbers changed, and expires one whose reason is gone', async () => {
    const result = await sync([gap(jessStaff, '2026-11-03', 60)]);
    expect(result).toMatchObject({ created: 0, updated: 1, expired: 1 });
    const [item] = (await asWorker((tx) => listOpenFeedItems(tx, NOW))).filter(
      (candidate) => candidate.kind === 'schedule_gaps',
    );
    expect(item?.payload).toMatchObject({ openMinutes: 60 });
    expect(await open()).not.toContain(`staff_overload:staff:${benStaff}:2026-11-04`);
  });

  it('opens an expired item again when its reason comes back', async () => {
    const back = overload(benStaff, '2026-11-04');
    expect(await sync([gap(jessStaff, '2026-11-03', 60), back])).toMatchObject({
      created: 0,
      updated: 1,
    });
    expect(await open()).toContain(`staff_overload:staff:${benStaff}:2026-11-04`);
  });

  it('expires items whose time has passed, and hides them from the feed at once', async () => {
    const afterGap = new Date('2026-11-03T22:00:00Z');
    expect(await open(undefined, afterGap)).not.toContain(
      `schedule_gaps:staff:${jessStaff}:2026-11-03`,
    );
    const result = await sync(
      [gap(jessStaff, '2026-11-03', 60), overload(benStaff, '2026-11-04')],
      afterGap,
    );
    expect(result).toMatchObject({ expired: 1 });
  });

  it('rejects a payload that is not an object or too large (checks)', async () => {
    const bad = { ...gap(jessStaff, '2026-11-05'), payload: { text: 'x'.repeat(3000) } };
    await expect(sync([bad])).rejects.toSatisfy((error) => sqlState(error) === '23514');
  });
});

describe('dismiss and snooze', () => {
  it('snoozes the same kind and subject for 30 days, other days included', async () => {
    const first = rebooking(maria, jessStaff);
    await sync([first]);
    const id = await idOf(`rebooking_due:client:${maria}:2026-10-27`);
    const dismissed = await as(jess, (tx) => closeFeedItem(tx, id, 'dismissed', NOW));
    expect(dismissed).toMatchObject({ status: 'dismissed' });
    expect(dismissed?.snoozedUntil?.toISOString()).toBe(later(30).toISOString());

    // The same item again is not revived; the same subject on another day is snoozed.
    const nextDue = {
      ...first,
      day: '2026-12-08',
      payload: { ...first.payload, dueOn: '2026-12-08' },
    };
    expect(await sync([first, nextDue])).toMatchObject({ created: 0, updated: 0, snoozed: 2 });
    expect(await open()).not.toContain(`rebooking_due:client:${maria}:2026-12-08`);
    // After the snooze both may come back: the same key (the same due date) too.
    const again = { ...first, expiresAt: later(60) };
    expect(await sync([again, nextDue], later(31))).toMatchObject({
      created: 1,
      updated: 1,
      snoozed: 0,
    });
    expect(await open(undefined, later(31))).toContain(`rebooking_due:client:${maria}:2026-10-27`);
    // Dismissed again (the counts below read it).
    const back = await idOf(`rebooking_due:client:${maria}:2026-10-27`);
    expect(await as(jess, (tx) => closeFeedItem(tx, back, 'dismissed', NOW))).toBeDefined();
  });

  it('records done, and closes an item only once', async () => {
    await sync([gap(jessStaff, '2026-11-06')]);
    const id = await idOf(`schedule_gaps:staff:${jessStaff}:2026-11-06`);
    expect(await as(ana, (tx) => closeFeedItem(tx, id, 'done', NOW))).toMatchObject({
      status: 'done',
      snoozedUntil: null,
    });
    expect(await as(ana, (tx) => closeFeedItem(tx, id, 'dismissed', NOW))).toBeUndefined();
  });

  it('counts dismissals and outcomes per kind', async () => {
    expect(await asWorker((tx) => countDismissals(tx, 'rebooking_due', later(-1)))).toBe(1);
    expect(await asWorker((tx) => countDismissals(tx, 'rebooking_due', later(1)))).toBe(0);
    const counts = await asWorker((tx) => feedOutcomeCounts(tx, later(-1)));
    expect(counts).toEqual(
      expect.arrayContaining([
        { kind: 'rebooking_due', status: 'dismissed', count: 1 },
        { kind: 'schedule_gaps', status: 'done', count: 1 },
      ]),
    );
  });
});

describe('staff scope (RLS)', () => {
  it("shows staff only their own items, never another's or the owners' only", async () => {
    await sync([
      gap(jessStaff, '2026-11-07'),
      gap(benStaff, '2026-11-07'),
      overload(jessStaff, '2026-11-07'),
    ]);
    const jessSees = await open(jess);
    expect(jessSees).toContain(`schedule_gaps:staff:${jessStaff}:2026-11-07`);
    expect(jessSees).not.toContain(`schedule_gaps:staff:${benStaff}:2026-11-07`);
    expect(jessSees).not.toContain(`staff_overload:staff:${jessStaff}:2026-11-07`);
    expect(await open(ana)).toEqual(
      expect.arrayContaining([
        `schedule_gaps:staff:${jessStaff}:2026-11-07`,
        `schedule_gaps:staff:${benStaff}:2026-11-07`,
        `staff_overload:staff:${jessStaff}:2026-11-07`,
      ]),
    );
  });

  it('lets staff dismiss only their own items, and not add any', async () => {
    const bens = await idOf(`schedule_gaps:staff:${benStaff}:2026-11-07`);
    expect(await as(jess, (tx) => closeFeedItem(tx, bens, 'dismissed', NOW))).toBeUndefined();
    await expect(
      as(jess, (tx) => syncFeedItems(tx, [gap(jessStaff, '2026-11-08')], NOW)),
    ).rejects.toSatisfy((error) => sqlState(error) === '42501');
  });

  it('adds the names a member may see when reading', async () => {
    const [item] = (await as(jess, (tx) => listOpenFeedItems(tx, NOW))).filter(
      (candidate) => candidate.kind === 'schedule_gaps',
    );
    expect(item).toMatchObject({ staffName: 'Jess', clientName: null, serviceName: null });
  });
});

describe('feed settings', () => {
  it('starts with suggestions on and nothing turned off, and stores a change', async () => {
    // Stored before S38a (no morning hour): read as the template's hour.
    expect(await asWorker(readFeedSettings)).toEqual({
      suggestionsPaused: false,
      disabledKinds: [],
      answeredKinds: [],
      morningHour: null,
    });
    const changed = {
      suggestionsPaused: true,
      disabledKinds: ['schedule_gaps' as const],
      answeredKinds: ['schedule_gaps' as const],
      morningHour: 8,
    };
    await as(ana, (tx) => writeFeedSettings(tx, changed));
    expect(await asWorker(readFeedSettings)).toEqual(changed);
  });
});

describe('insight runs', () => {
  const EVERY_HOUR = 3_600_000;
  const due = async (at: Date) =>
    (await listDueInsightRuns(db, at, EVERY_HOUR, 1000)).map((run) => run.tenantId);

  it('lists a new business as due, then not after its run, then due when asked or stale', async () => {
    const other = TenantIdSchema.parse(
      (await createTenant(db, { name: 'Fig', slug: 'fig-feed', timeZone: 'Asia/Kolkata' })).id,
    );
    const run = (at: Date) =>
      withTenant(db, other, async (tx) => {
        const seen = await startInsightRun(tx);
        if (seen === undefined) throw new Error('locked');
        await markInsightRun(tx, at, seen);
        return seen;
      });
    expect(await due(NOW)).toContain(other);
    expect(await run(NOW)).toBe(0);
    expect(await due(NOW)).not.toContain(other);

    await withTenant(db, other, requestInsightRun);
    expect(await due(NOW)).toContain(other);
    expect(await run(NOW)).toBe(1);
    expect(await due(NOW)).not.toContain(other);

    expect(await due(new Date(NOW.getTime() + EVERY_HOUR))).toContain(other);
  });

  it('never loses a request made while a run is going', async () => {
    const other = TenantIdSchema.parse(
      (await createTenant(db, { name: 'Oak', slug: 'oak-feed', timeZone: 'America/Phoenix' })).id,
    );
    await withTenant(db, other, async (tx) => {
      const seen = await startInsightRun(tx);
      // A second worker skips the business while the lock is held.
      expect(await withTenant(db, other, startInsightRun)).toBeUndefined();
      // A booking change commits during the run, without waiting for it.
      await withTenant(db, other, requestInsightRun);
      await markInsightRun(tx, NOW, seen ?? 0);
    });
    expect(await due(NOW)).toContain(other);
  });

  it('lets a staff member ask for a run (a booking change in their request)', async () => {
    await expect(as(jess, requestInsightRun)).resolves.toBeUndefined();
  });
});

describe('rebooking nudges (S36)', () => {
  let sara: string;
  let kim: string;
  let lee: string;
  const explanation = {
    requestMessageId: null,
    steps: [],
    facts: [],
    alternatives: [],
    untrustedContext: true,
    decision: { outcome: 'propose' as const, reason: 'setting' as const },
  };
  const propose = (clientId: string, key: string, createdAt = NOW) =>
    asWorker(async (tx) => {
      const row = await insertProposal(tx, {
        action: 'message.rebooking_nudge',
        tool: 'send_rebooking_nudge',
        targetKey: nudgeTargetKey(clientId),
        idempotencyKey: `nudge.${key}`,
        payload: { clientId },
        preview: {},
        fingerprint: 'a'.repeat(64),
        explanation,
        requestedBy: null,
        recordOwner: null,
        expiresAt: new Date(createdAt.getTime() + DAY_MS),
        createdAt,
      });
      if (row === undefined) throw new Error('not stored');
      return row.id;
    });
  const settle = (id: string, status: 'expired' | 'superseded') =>
    asWorker((tx) =>
      decideProposal(tx, ActionProposalIdSchema.parse(id), { status, by: null, at: NOW }),
    );
  const draftable = async () =>
    (await asWorker((tx) => listDraftableRebookings(tx, NOW, 50))).map((item) => item.clientId);

  beforeAll(async () => {
    await asWorker(async (tx) => {
      sara = (
        await insertClient(tx, {
          name: 'Sara Kim',
          email: 'sara@example.test',
          phone: null,
          source: 'team',
        })
      ).id;
      kim = (
        await insertClient(tx, {
          name: 'Kim Lee',
          email: 'kim@example.test',
          phone: null,
          source: 'team',
        })
      ).id;
      lee = (
        await insertClient(tx, {
          name: 'Lee Park',
          email: 'lee@example.test',
          phone: null,
          source: 'team',
        })
      ).id;
    });
    await sync([
      rebooking(maria, jessStaff),
      rebooking(sara, jessStaff),
      rebooking(kim, benStaff),
      rebooking(lee, jessStaff),
    ]);
  });

  it('drafts only for clients with an email who did not opt out', async () => {
    expect(await draftable()).toEqual(expect.arrayContaining([sara, kim, lee]));
    expect(await draftable()).not.toContain(maria);
    const first = await asWorker((tx) => optOutClientEmail(tx, ClientIdSchema.parse(lee), NOW));
    expect(first).toEqual({ at: NOW, changed: true });
    // The first opt-out stays, and the second changed nothing (one audit entry, S36b).
    expect(
      await asWorker((tx) => optOutClientEmail(tx, ClientIdSchema.parse(lee), later(1))),
    ).toEqual({ at: NOW, changed: false });
    expect(await draftable()).not.toContain(lee);
  });

  it("keeps to the limit, most overdue first: the morning pass's daily draft cap (S38b)", async () => {
    const all = await asWorker((tx) => listDraftableRebookings(tx, NOW, 50));
    expect(all.length).toBeGreaterThan(1);
    const capped = await asWorker((tx) => listDraftableRebookings(tx, NOW, 1));
    expect(capped).toEqual(all.slice(0, 1));
    await expect(asWorker((tx) => listDraftableRebookings(tx, NOW, 0))).rejects.toThrow();
    await expect(asWorker((tx) => listDraftableRebookings(tx, NOW, 201))).rejects.toThrow();
  });

  it('drafts the most slipping first, an item from before S84 from its due day (S84)', async () => {
    const withRange = (clientId: string, dueOn: string, slippingOn?: string): FeedCandidate => {
      const base = rebooking(clientId, jessStaff);
      return {
        ...base,
        day: dueOn,
        payload: {
          ...base.payload,
          dueOn,
          ...(slippingOn !== undefined && { usualFromDays: 35, usualToDays: 49, slippingOn }),
        },
      };
    };
    const order = async () =>
      (await draftable()).filter((clientId) => clientId === sara || clientId === kim);
    // Sara was due first, but her rhythm is loose: Kim slips out of his range sooner.
    await sync([
      withRange(sara, '2026-10-20', '2026-11-20'),
      withRange(kim, '2026-10-27', '2026-11-01'),
    ]);
    expect(await order()).toEqual([kim, sara]);
    // An item written before S84 has no slipping day: it counts from its due day.
    await sync([withRange(sara, '2026-10-20', '2026-11-20'), withRange(kim, '2026-10-27')]);
    expect(await order()).toEqual([kim, sara]);
    await sync([withRange(sara, '2026-10-20', '2026-10-21'), withRange(kim, '2026-10-27')]);
    expect(await order()).toEqual([sara, kim]);
    // Back to the suite's items.
    await sync([
      rebooking(maria, jessStaff),
      rebooking(sara, jessStaff),
      rebooking(kim, benStaff),
      rebooking(lee, jessStaff),
    ]);
  });

  it('keeps a client with a nudge in their interval away, whatever came of it', async () => {
    const old = await propose(kim, 'kim-old', new Date(NOW.getTime() - 50 * DAY_MS));
    await settle(old, 'expired');
    expect(await draftable()).toContain(kim);
    // Superseded reached no one (S36b): refused at approval, it keeps nobody away.
    const refused = await propose(kim, 'kim-refused', new Date(NOW.getTime() - 5 * DAY_MS));
    await settle(refused, 'superseded');
    expect(await draftable()).toContain(kim);
    await propose(kim, 'kim-new', new Date(NOW.getTime() - 10 * DAY_MS));
    expect(await draftable()).not.toContain(kim);
  });

  it('links an item to its proposal, follows a replacement, and settles it once', async () => {
    const [item] = (await asWorker((tx) => listDraftableRebookings(tx, NOW, 50))).filter(
      (each) => each.clientId === sara,
    );
    if (item === undefined) throw new Error('no item for Sara');
    const first = await propose(sara, 'sara-1');
    expect(await asWorker((tx) => linkFeedItemToProposal(tx, item.itemId, first))).toBe(true);
    // Linked once: no longer a suggestion, so neither linked again nor drafted again.
    expect(await asWorker((tx) => linkFeedItemToProposal(tx, item.itemId, first))).toBe(false);
    expect(await open()).not.toContain(`rebooking_due:client:${sara}:2026-10-27`);
    // The pass leaves a waiting item alone.
    await sync([rebooking(maria, jessStaff), rebooking(kim, benStaff)]);
    expect((await asWorker((tx) => listWaitingFeedItems(tx))).map((each) => each.id)).toContain(
      item.itemId,
    );
    // Staff see waiting items addressed to them only.
    expect((await as(ben, (tx) => listWaitingFeedItems(tx))).map((each) => each.id)).not.toContain(
      item.itemId,
    );
    // Her due day moves (S84: her own rhythm), while the nudge still waits: no second card.
    const moved = { ...rebooking(sara, jessStaff), day: '2026-10-20' };
    await sync([rebooking(maria, jessStaff), rebooking(kim, benStaff), moved]);
    expect(await open()).not.toContain(`rebooking_due:client:${sara}:2026-10-20`);

    // The first was superseded (an edit): its replacement takes the same target.
    await settle(first, 'superseded');
    const second = await propose(sara, 'sara-2');
    expect(await asWorker((tx) => repointFeedItems(tx, first, second))).toBe(1);
    expect(await asWorker((tx) => settleFeedItemsOf(tx, first, 'done', NOW))).toBe(0);
    expect(await asWorker((tx) => settleFeedItemsOf(tx, second, 'dismissed', NOW))).toBe(1);
    expect(await asWorker((tx) => settleFeedItemsOf(tx, second, 'done', NOW))).toBe(0);
    // Turned down reads as a dismissal: snoozed 30 days, so the pass leaves it out.
    const result = await sync([rebooking(sara, jessStaff)]);
    expect(result.snoozed).toBe(1);
  });

  it('lists a business for the morning pass until its next morning, then again', async () => {
    const other = TenantIdSchema.parse(
      (await createTenant(db, { name: 'Elm', slug: 'elm-feed', timeZone: 'America/Chicago' })).id,
    );
    expect(await listDueDraftRuns(db, NOW, 1000)).toContain(other);
    expect(await withTenant(db, other, readDraftsDueAt)).toBeNull();
    await withTenant(db, other, (tx) => setDraftsDueAt(tx, later(1)));
    expect(await listDueDraftRuns(db, NOW, 1000)).not.toContain(other);
    expect(await listDueDraftRuns(db, later(1), 1000)).toContain(other);
    expect(await withTenant(db, other, readDraftsDueAt)).toEqual(later(1));
    // Claimed once: of two workers, one moves it on.
    const claims = await Promise.all([
      withTenant(db, other, (tx) => claimDraftsRun(tx, later(1), later(2))),
      withTenant(db, other, (tx) => claimDraftsRun(tx, later(1), later(2))),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await withTenant(db, other, (tx) => claimDraftsRun(tx, later(1), later(2)))).toBe(false);
  });

  it('keeps a mailing address within its bounds', async () => {
    const tenantRow = await asWorker((tx) =>
      updateCurrentTenantMailingAddress(tx, '12 Main St\nSpringfield, IL 62701'),
    );
    expect(tenantRow?.mailingAddress).toBe('12 Main St\nSpringfield, IL 62701');
    await expect(
      asWorker((tx) => tx.execute(sql`UPDATE tenants SET mailing_address = 'x'`)),
    ).rejects.toSatisfy((error: unknown) => sqlState(error) === '23514');
    expect(
      (await asWorker((tx) => updateCurrentTenantMailingAddress(tx, null)))?.mailingAddress,
    ).toBeNull();
  });
});

describe('the daily briefing (S38a)', () => {
  const DAY = '2026-11-03';
  const counts = {
    bookingCount: 3,
    firstStartsAt: '2026-11-03T14:00:00.000Z',
    gapCount: 1,
    openMinutes: 60,
  };
  const business = (bookingCount = 3): BriefingCandidate => ({
    staffMemberId: null,
    day: DAY,
    payload: DailyBriefingPayloadSchema.parse({
      scope: 'business',
      ...counts,
      bookingCount,
      needsOkCount: 1,
      rebookingDueCount: 2,
      waitlistWaiting: 0,
      waitlistOffered: 0,
      waitlistClaimed: 0,
    }),
    expiresAt: new Date('2026-11-04T05:00:00Z'),
  });
  const own = (staffId: string): BriefingCandidate => ({
    staffMemberId: staffId,
    day: DAY,
    payload: DailyBriefingPayloadSchema.parse({
      scope: 'staff',
      ...counts,
      needsOkCount: null,
      rebookingDueCount: null,
      waitlistWaiting: null,
      waitlistOffered: null,
      waitlistClaimed: null,
    }),
    expiresAt: new Date('2026-11-04T05:00:00Z'),
  });
  const AT = new Date('2026-11-03T12:00:00Z');

  it('writes one per subject a day: a second run updates it, a read one stays read', async () => {
    expect(await asWorker((tx) => writeBriefings(tx, [business(), own(jessStaff)]))).toBe(2);
    expect(await asWorker((tx) => writeBriefings(tx, [business(5), own(jessStaff)]))).toBe(0);
    const owners = await as(ana, (tx) => readBriefing(tx, 'business', AT));
    expect(owners?.payload).toMatchObject({ scope: 'business', bookingCount: 5 });
    expect(owners?.subjectKey).toBe(`business:${tenant}`);
    // Never among the suggestions.
    expect(await open(ana, AT)).not.toContain(owners?.dedupeKey);

    if (owners === undefined) throw new Error('no briefing');
    expect(
      await as(ana, (tx) => closeFeedItem(tx, FeedItemIdSchema.parse(owners.id), 'done', AT)),
    ).toBeDefined();
    expect(await as(ana, (tx) => readBriefing(tx, 'business', AT))).toBeUndefined();
    await asWorker((tx) => writeBriefings(tx, [business(7)]));
    expect(await as(ana, (tx) => readBriefing(tx, 'business', AT))).toBeUndefined();
  });

  it("shows a staff member only their own day, never the business's or a colleague's", async () => {
    await asWorker((tx) => writeBriefings(tx, [own(benStaff)]));
    expect((await as(jess, (tx) => readBriefing(tx, 'own', AT)))?.staffMemberId).toBe(jessStaff);
    expect((await as(ben, (tx) => readBriefing(tx, 'own', AT)))?.staffMemberId).toBe(benStaff);
    expect(await as(jess, (tx) => readBriefing(tx, 'business', AT))).toBeUndefined();
    // Gone at the end of the local day.
    expect(
      await as(jess, (tx) => readBriefing(tx, 'own', new Date('2026-11-04T06:00:00Z'))),
    ).toBeUndefined();
  });

  it('rejects names or free text in a briefing (the payload schema)', async () => {
    const bad = { ...business(), payload: { ...business().payload, note: 'Maria at 9' } };
    await expect(
      asWorker((tx) => writeBriefings(tx, [bad as unknown as BriefingCandidate])),
    ).rejects.toThrow();
  });

  it('counts the proposals waiting for an OK and the regulars due back', async () => {
    const fresh = (
      await asWorker((tx) =>
        insertClient(tx, { name: 'Lena Park', email: null, phone: null, source: 'team' }),
      )
    ).id;
    await sync([rebooking(fresh, jessStaff)], AT);
    const withIt = await asWorker((tx) => briefingCounts(tx, AT));
    await sync([], AT);
    const without = await asWorker((tx) => briefingCounts(tx, AT));
    expect(withIt.rebookingDue - without.rebookingDue).toBe(1);
    expect(Number.isInteger(withIt.needsOk)).toBe(true);
  });

  it('claims the briefing on its own clock, apart from the drafts pass', async () => {
    const other = TenantIdSchema.parse(
      (await createTenant(db, { name: 'Ash', slug: 'ash-feed', timeZone: 'America/Denver' })).id,
    );
    expect(await listDueMorningRuns(db, 'briefing', NOW, 1000)).toContain(other);
    expect(
      await withTenant(db, other, (tx) => claimMorningRun(tx, 'briefing', NOW, later(1))),
    ).toBe(true);
    expect(await listDueMorningRuns(db, 'briefing', NOW, 1000)).not.toContain(other);
    // The drafts pass is still due.
    expect(await listDueMorningRuns(db, 'drafts', NOW, 1000)).toContain(other);
    expect(
      await withTenant(db, other, (tx) => claimMorningRun(tx, 'briefing', NOW, later(1))),
    ).toBe(false);
  });
});
