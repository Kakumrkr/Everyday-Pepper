import {
  BookingIdSchema,
  ServiceIdSchema,
  StaffMemberIdSchema,
  TemplateIdSchema,
  type BookingId,
  type StaffMemberId,
} from '@pepper/contracts';
import { withdrawPendingProposal } from '@pepper/core';
import {
  findBooking,
  findCurrentTenant,
  findPendingProposalFor,
  listPendingProposals,
  lockPendingProposalFor,
  findService,
  listBookingRules,
  listBusyBlocksBetween,
  listOccupancy,
  listStaffMembers,
  listTimeOffBetween,
  listWorkingHoursOf,
  type BookingRow,
  type TenantTx,
} from '@pepper/db';
import {
  planDayReplan,
  REPLAN_LATER_DAYS,
  replanWindow,
  type ReplanOption,
  type ReplanVisit,
} from '../bookings/day-replan.js';
import { existingBookingOf, LOAD_MARGIN_MS, staffAvailabilityOf } from '../bookings/planning.js';
import { rowsToRules } from '../mapping.js';
import { serviceToBook, type TemplateRuleDefaultsOf } from './availability.js';

// The day re-planner's data (S83, ADR-0075; AC-X-256): a new time off's booked visits today or
// tomorrow, and everyone's hours, time off, busy times, bookings and rules, read in the time
// off's own transaction, then planned by the pure `planDayReplan`. It only reads: the proposer
// in `@pepper/ai` turns each answer into a card, and approving one re-checks it under a lock.

const DAY_MS = 86_400_000;

/** A day is re-planned for at most this many visits (a 1–6 chair shop books far fewer). */
export const REPLAN_MAX_VISITS = 30;

/** The system tool a re-plan card runs (`@pepper/ai`'s `replan_visit`). */
export const REPLAN_TOOL = 'replan_visit';

/** The trust layer's target for a visit's re-plan card: one card per visit. */
export function replanTargetKey(bookingId: string): string {
  return `replan:booking:${bookingId}`;
}

/** One visit the time off covers, and what the planner proposes for it. */
export interface DayReplanItem {
  bookingId: BookingId;
  staffMemberId: StaffMemberId;
  startsAt: Date;
  option: ReplanOption;
}

/**
 * The plan for `timeOff`, in the caller's transaction (the business's): its staff member's
 * booked visits that start in [now, the end of tomorrow) locally, haven't started, and whose
 * appointment the time off overlaps. Empty when there are none.
 */
export async function planTimeOffReplanIn(
  tx: TenantTx,
  timeOff: { staffMemberId: string; startsAt: Date; endsAt: Date },
  options: { now: number; templateRuleDefaults?: TemplateRuleDefaultsOf | undefined },
): Promise<DayReplanItem[]> {
  const tenant = await findCurrentTenant(tx);
  if (tenant === undefined) throw new Error('No tenant in this transaction');
  const { now } = options;
  const window = replanWindow(tenant.timeZone, now);
  const from = Math.max(timeOff.startsAt.getTime(), window.from);
  const to = Math.min(timeOff.endsAt.getTime(), window.to);
  if (from >= to) return [];
  const absent = StaffMemberIdSchema.parse(timeOff.staffMemberId);
  const covered = (
    await listOccupancy(tx, {
      from: new Date(from),
      to: new Date(to),
      staffMemberIds: [absent],
      limit: REPLAN_MAX_VISITS,
    })
  ).filter(
    (o) =>
      o.startsAt.getTime() >= now &&
      o.startsAt.getTime() < window.to &&
      o.startsAt.getTime() < to &&
      o.endsAt.getTime() > from,
  );
  const visits: ReplanVisit[] = [];
  for (const occupancy of covered) {
    const booking = await findBooking(tx, BookingIdSchema.parse(occupancy.bookingId));
    if (booking?.status !== 'confirmed') continue;
    const service = await findService(tx, ServiceIdSchema.parse(booking.serviceId));
    if (service === undefined) continue;
    visits.push({
      bookingId: occupancy.bookingId,
      staffMemberId: absent,
      booking: existingBookingOf(occupancy),
      service: serviceToBook(service),
    });
  }
  if (visits.length === 0) return [];

  const staff = await listStaffMembers(tx);
  const ids = staff.map((s) => StaffMemberIdSchema.parse(s.id));
  const around = {
    from: new Date(now - LOAD_MARGIN_MS),
    to: new Date(now + REPLAN_LATER_DAYS * DAY_MS + LOAD_MARGIN_MS),
  };
  const rules = rowsToRules(await listBookingRules(tx)).rules;
  const templateDefaults =
    options.templateRuleDefaults?.(TemplateIdSchema.nullable().parse(tenant.templateId)) ?? {};
  const hours = await listWorkingHoursOf(tx, ids);
  const timeOffRows = await listTimeOffBetween(tx, ids, around);
  const busy = await listBusyBlocksBetween(tx, ids, around);
  const planned = new Set(visits.map((v) => v.bookingId));
  // The visits themselves are added back by the planner (each aside while it is planned).
  const occupancy = (await listOccupancy(tx, { ...around, staffMemberIds: ids })).filter(
    (o) => !planned.has(o.bookingId),
  );
  const plan = planDayReplan(visits, {
    timeZone: tenant.timeZone,
    now,
    staff: staff.map((s) =>
      staffAvailabilityOf({
        staff: s,
        hours,
        timeOff: timeOffRows,
        busy,
        occupancy,
        rules,
        templateDefaults,
      }),
    ),
  });
  return plan.map((proposal) => {
    const visit = visits.find((v) => v.bookingId === proposal.bookingId);
    // The planner answers for exactly the visits it was given.
    if (visit === undefined) throw new Error('The re-planner lost a visit');
    return {
      bookingId: BookingIdSchema.parse(proposal.bookingId),
      staffMemberId: absent,
      startsAt: new Date(visit.booking.start),
      option: proposal.option,
    };
  });
}

/** What a re-plan card's payload says about the visit it was made for. */
interface ReplanShown {
  timeOffId?: unknown;
  startsAt?: unknown;
  staffMemberId?: unknown;
}

/**
 * Takes the visit's waiting re-plan card away when the visit no longer matches it (AC-X-258):
 * moved, given to someone else, cancelled or done. Called by every booking write
 * (`keepReminderInStep`); a card being approved this moment is skipped (it moves the visit).
 */
export async function keepReplanCardInStep(
  tx: TenantTx,
  row: Pick<BookingRow, 'id' | 'status' | 'startsAt' | 'staffMemberId'>,
  now: number,
): Promise<void> {
  const target = replanTargetKey(row.id);
  const pending = await findPendingProposalFor(tx, target);
  if (pending === undefined) return;
  const shown = pending.payload as ReplanShown | null;
  if (
    row.status === 'confirmed' &&
    typeof shown?.startsAt === 'string' &&
    Date.parse(shown.startsAt) === row.startsAt.getTime() &&
    shown.staffMemberId === row.staffMemberId
  ) {
    return;
  }
  await withdrawPendingProposal(tx, target, new Date(now));
}

/** Waiting proposals looked over at a time when a time off is removed. */
const WITHDRAW_PAGE = 500;

/**
 * Takes away the waiting re-plan cards of a removed time off (AC-X-258): its visits can stay
 * where they are. Returns how many went.
 */
export async function withdrawReplanCardsOf(
  tx: TenantTx,
  timeOffId: string,
  now: number,
): Promise<number> {
  const at = new Date(now);
  let withdrawn = 0;
  for (;;) {
    // Only the re-plan cards (S83 review: other proposals never crowd them out of a page).
    const page = await listPendingProposals(tx, at, WITHDRAW_PAGE, undefined, REPLAN_TOOL);
    let taken = 0;
    for (const proposal of page) {
      if ((proposal.payload as ReplanShown | null)?.timeOffId !== timeOffId) continue;
      if (await withdrawPendingProposal(tx, proposal.targetKey, at)) taken += 1;
    }
    withdrawn += taken;
    if (page.length < WITHDRAW_PAGE || taken === 0) return withdrawn;
  }
}

/**
 * Waits for and locks the visit's re-plan card, if one waits (S83 review, as `lockReleaseCard`):
 * a booking write calls it before it locks the booking, the order an approval takes them (the
 * card, then the booking). An approval's dry run releases the booking's lock when its savepoint
 * rolls back; a move landing in that gap would skip the card it holds and leave it waiting.
 */
export async function lockReplanCard(tx: TenantTx, bookingId: string): Promise<void> {
  await lockPendingProposalFor(tx, replanTargetKey(bookingId));
}
