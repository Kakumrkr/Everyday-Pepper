import {
  BookingIdSchema,
  StaffMemberIdSchema,
  TimeOffIdSchema,
  TimeOffInputSchema,
  TimeOffQuerySchema,
  type StaffMemberId,
  type TimeOff,
  type TimeOffId,
  type TimeOffInput,
  type TimeOffQuery,
} from '@pepper/contracts';
import { auditActorOf, requirePermission, systemClock, type Actor, type Clock } from '@pepper/core';
import {
  appendAuditEntry,
  deleteTimeOff,
  findBooking,
  findStaffMember,
  findTimeOff,
  insertTimeOff,
  listStaffMembers,
  listTimeOff as listTimeOffRows,
  listOccupancy,
  listTimeOffBetween as listTimeOffRowsBetween,
  lockStaffMember,
  withTenant,
  type Database,
  type StaffMemberRecord,
  type TenantTx,
} from '@pepper/db';
import { StaffMemberNotFoundError, TimeOffNotFoundError } from '../errors.js';
import { staffOwner, timeOffAuditValues, toTimeOff } from '../mapping.js';
import { withdrawReplanCardsOf } from './day-replan.js';
import { requestInsights } from './insights.js';

// Time off (ADR-0015). Everyone in the business may see it (`staff.read`); `time_off.manage`
// lets owners and managers change anyone's and a staff member only their own, i.e. the staff
// member linked to their login.

/** A staff member's time off ending after `from` (default: now), by start. */
export async function listTimeOff(
  db: Database,
  actor: Actor,
  staffMemberId: StaffMemberId,
  query: TimeOffQuery = {},
  options: { clock?: Clock } = {},
): Promise<TimeOff[]> {
  requirePermission(actor, 'staff.read');
  const id = StaffMemberIdSchema.parse(staffMemberId);
  const { from, limit } = TimeOffQuerySchema.parse(query);
  const since = from === undefined ? (options.clock ?? systemClock).now() : new Date(from);
  return withTenant(db, actor.context.tenantId, async (tx) => {
    if ((await findStaffMember(tx, id)) === undefined) throw new StaffMemberNotFoundError();
    const rows = await listTimeOffRows(tx, id, { from: since, limit });
    return rows.map(toTimeOff);
  });
}

export interface AddTimeOffOptions {
  /**
   * Called in the time off's own transaction once it is stored (S83: the day re-planner's
   * cards, which the app proposes; modules don't import the AI layer).
   */
  onAdded?: (tx: TenantTx, entry: TimeOff) => Promise<void>;
}

/** Adds time off for a staff member. */
export async function addTimeOff(
  db: Database,
  actor: Actor,
  staffMemberId: StaffMemberId,
  input: TimeOffInput,
  options: AddTimeOffOptions = {},
): Promise<TimeOff> {
  // At all first, so a role without it learns nothing about the staff member.
  requirePermission(actor, 'time_off.manage');
  const id = StaffMemberIdSchema.parse(staffMemberId);
  const fields = TimeOffInputSchema.parse(input);
  return withTenant(db, actor.context.tenantId, (tx) =>
    addTimeOffIn(tx, actor, id, fields, options),
  );
}

/** `addTimeOff` inside the caller's transaction. */
export async function addTimeOffIn(
  tx: TenantTx,
  actor: Actor,
  staffMemberId: StaffMemberId,
  input: TimeOffInput,
  options: AddTimeOffOptions = {},
): Promise<TimeOff> {
  requirePermission(actor, 'time_off.manage');
  const id = StaffMemberIdSchema.parse(staffMemberId);
  const { startsAt, endsAt } = TimeOffInputSchema.parse(input);
  await authorise(tx, actor, id);
  const row = await insertTimeOff(tx, {
    staffMemberId: id,
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
    createdBy: actor.context.userId,
  });
  await requestInsights(tx);
  await appendAuditEntry(tx, {
    actor: auditActorOf(actor),
    change: {
      action: 'time_off.created',
      entity: { type: 'time_off', id: row.id },
      before: null,
      after: timeOffAuditValues(row),
    },
    requestId: actor.requestId,
  });
  const entry = toTimeOff(row);
  await options.onAdded?.(tx, entry);
  return entry;
}

/** How many booked visits look at most this far: more says "many" well enough. */
const BOOKED_VISITS_COUNTED = 500;

/**
 * How many of a staff member's booked visits, not yet started at `now`, the time off overlaps
 * (S83, AC-X-259): the editor says so, so nobody is left booked on a day off unawares.
 */
export async function countBookedVisitsIn(
  tx: TenantTx,
  entry: Pick<TimeOff, 'staffMemberId' | 'startsAt' | 'endsAt'>,
  now: Date,
): Promise<number> {
  const from = new Date(Math.max(Date.parse(entry.startsAt), now.getTime()));
  const to = new Date(entry.endsAt);
  if (from >= to) return 0;
  const occupied = await listOccupancy(tx, {
    from,
    to,
    staffMemberIds: [StaffMemberIdSchema.parse(entry.staffMemberId)],
    limit: BOOKED_VISITS_COUNTED,
  });
  let booked = 0;
  for (const o of occupied) {
    if (o.startsAt < now || o.startsAt >= to || o.endsAt <= from) continue;
    if ((await findBooking(tx, BookingIdSchema.parse(o.bookingId)))?.status === 'confirmed')
      booked += 1;
  }
  return booked;
}

/** Removes a staff member's time-off entry. */
export async function removeTimeOff(
  db: Database,
  actor: Actor,
  staffMemberId: StaffMemberId,
  timeOffId: TimeOffId,
  options: { clock?: Clock } = {},
): Promise<void> {
  requirePermission(actor, 'time_off.manage');
  const id = StaffMemberIdSchema.parse(staffMemberId);
  const entryId = TimeOffIdSchema.parse(timeOffId);
  await withTenant(db, actor.context.tenantId, (tx) =>
    removeTimeOffIn(tx, actor, id, entryId, options),
  );
}

/** `removeTimeOff` inside the caller's transaction. */
export async function removeTimeOffIn(
  tx: TenantTx,
  actor: Actor,
  staffMemberId: StaffMemberId,
  timeOffId: TimeOffId,
  options: { clock?: Clock } = {},
): Promise<void> {
  requirePermission(actor, 'time_off.manage');
  const id = StaffMemberIdSchema.parse(staffMemberId);
  const entryId = TimeOffIdSchema.parse(timeOffId);
  await authorise(tx, actor, id);
  const row = await deleteTimeOff(tx, id, entryId);
  if (row === undefined) throw new TimeOffNotFoundError();
  // Its visits can stay where they are: their re-plan cards go (S83, AC-X-258).
  await withdrawReplanCardsOf(tx, row.id, (options.clock ?? systemClock).now().getTime());
  await requestInsights(tx);
  await appendAuditEntry(tx, {
    actor: auditActorOf(actor),
    change: {
      action: 'time_off.deleted',
      entity: { type: 'time_off', id: row.id },
      before: timeOffAuditValues(row),
      after: null,
    },
    requestId: actor.requestId,
  });
}

/** One time-off entry by its id, in the caller's transaction (S26b); everyone may see it. */
export async function getTimeOffIn(
  tx: TenantTx,
  actor: Actor,
  timeOffId: TimeOffId,
): Promise<TimeOff> {
  requirePermission(actor, 'staff.read');
  const row = await findTimeOff(tx, TimeOffIdSchema.parse(timeOffId));
  if (row === undefined) throw new TimeOffNotFoundError();
  return toTimeOff(row);
}

/**
 * Every staff member's time off overlapping [from, to) (or only `staffMemberIds`'), by start, in
 * the caller's transaction. Everyone in the business may see it.
 */
export async function listTimeOffBetweenIn(
  tx: TenantTx,
  actor: Actor,
  range: { from: Date; to: Date },
  staffMemberIds?: readonly StaffMemberId[],
): Promise<TimeOff[]> {
  requirePermission(actor, 'staff.read');
  const ids =
    staffMemberIds?.map((id) => StaffMemberIdSchema.parse(id)) ??
    (await listStaffMembers(tx)).map((staff) => StaffMemberIdSchema.parse(staff.id));
  return (await listTimeOffRowsBetween(tx, ids, range)).map(toTimeOff);
}

/**
 * Locks the staff member and checks the actor may manage their time off: anyone's for owners
 * and managers, their own for staff. The link is read in this transaction, so unlinking a
 * staff member takes effect at once.
 */
async function authorise(
  tx: TenantTx,
  actor: Actor,
  id: StaffMemberId,
): Promise<StaffMemberRecord> {
  const staff = await lockStaffMember(tx, id);
  if (staff === undefined) throw new StaffMemberNotFoundError();
  requirePermission(actor, 'time_off.manage', staffOwner(staff));
  return staff;
}
