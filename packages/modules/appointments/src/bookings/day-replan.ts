import type { StaffMemberId } from '@pepper/contracts';
import {
  availableSlots,
  type ExistingBooking,
  type ServiceToBook,
  type StaffAvailability,
} from '../availability/engine.js';
import { addDays, fromZoned, toZoned } from '../availability/zoned-time.js';
import { nearestSlots } from './planning.js';

// The day re-planner (S83, ADR-0075; AC-X-256, AC-X-257): when a staff member takes today or
// tomorrow off over booked visits, a move for each visit. Pure and deterministic, like the
// availability engine it asks: no clock, no database, no model. For each visit, in start order:
// the same time with a colleague who offers the service, else the nearest free time with the
// same staff member, else ask the client. Every visit's own time stays taken while the others
// are planned, and every move planned so far counts, so any subset of the moves can be approved,
// in any order.

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** How far ahead of now a later time with the same staff member is looked for. */
export const REPLAN_LATER_DAYS = 14;
/** How many local days, from today, a new time off is re-planned for (today and tomorrow). */
export const REPLAN_DAYS = 2;

/** A booked visit the time off now covers. */
export interface ReplanVisit {
  bookingId: string;
  staffMemberId: StaffMemberId;
  /** The appointment, [start, end) in epoch ms, and its stored buffers. */
  booking: ExistingBooking;
  /** The visit's service as the engine books it (a move books its current length and buffers). */
  service: ServiceToBook;
}

/**
 * Everyone who might take a visit, as the engine reads them; their `bookings` are everything
 * except the visits being re-planned (the planner adds those back itself).
 */
export interface ReplanWorld {
  timeZone: string;
  now: number;
  staff: readonly StaffAvailability[];
}

export type ReplanOption =
  | { kind: 'colleague'; staffMemberId: StaffMemberId; start: number }
  | { kind: 'later'; staffMemberId: StaffMemberId; start: number }
  | { kind: 'ask' };

export interface ReplanProposal {
  bookingId: string;
  option: ReplanOption;
}

/** The visits a time off re-plans: those starting in [now, the end of tomorrow) locally. */
export function replanWindow(timeZone: string, now: number): { from: number; to: number } {
  const today = toZoned(timeZone, now);
  return { from: now, to: fromZoned(timeZone, addDays(today, REPLAN_DAYS), 0) };
}

/** The plan: one proposal per visit, in start order (then booking id). */
export function planDayReplan(
  visits: readonly ReplanVisit[],
  world: ReplanWorld,
): ReplanProposal[] {
  const ordered = [...visits].sort(
    (a, b) => a.booking.start - b.booking.start || a.bookingId.localeCompare(b.bookingId),
  );
  /** The moves planned so far, by the staff member they go to. */
  const claimed = new Map<string, ExistingBooking[]>();
  return ordered.map((visit) => {
    const option = optionFor(visit, ordered, claimed, world);
    if (option.kind !== 'ask') {
      const taken = claimed.get(option.staffMemberId) ?? [];
      taken.push(occupancyAt(visit.service, option.start));
      claimed.set(option.staffMemberId, taken);
    }
    return { bookingId: visit.bookingId, option };
  });
}

function optionFor(
  visit: ReplanVisit,
  visits: readonly ReplanVisit[],
  claimed: ReadonlyMap<string, readonly ExistingBooking[]>,
  world: ReplanWorld,
): ReplanOption {
  // Every other visit keeps its own time (it may not be moved), and every planned move counts.
  const staff = world.staff.map((member): StaffAvailability => ({
    ...member,
    bookings: [
      ...member.bookings,
      ...visits
        .filter((v) => v !== visit && v.staffMemberId === member.staffMemberId)
        .map((v) => v.booking),
      ...(claimed.get(member.staffMemberId) ?? []),
    ],
  }));
  const start = visit.booking.start;
  const colleague = availableSlots({
    timeZone: world.timeZone,
    now: world.now,
    from: start,
    to: start + 1,
    service: visit.service,
    staff: staff.filter((member) => member.staffMemberId !== visit.staffMemberId),
  })[0];
  if (colleague !== undefined) {
    return { kind: 'colleague', staffMemberId: colleague.staffMemberId, start };
  }
  const later = nearestSlots(
    availableSlots({
      timeZone: world.timeZone,
      now: world.now,
      from: world.now,
      to: world.now + REPLAN_LATER_DAYS * DAY_MS,
      service: visit.service,
      staff: staff.filter((member) => member.staffMemberId === visit.staffMemberId),
      // Its own time is no move (a visit the time off only touches may still have it).
    }).filter((slot) => slot.start !== start),
    start,
    1,
  )[0];
  if (later !== undefined) {
    return { kind: 'later', staffMemberId: visit.staffMemberId, start: later.start };
  }
  return { kind: 'ask' };
}

/** The time a move takes with its service's length and buffers. */
export function occupancyAt(service: ServiceToBook, start: number): ExistingBooking {
  return {
    start,
    end: start + service.durationMinutes * MINUTE_MS,
    bufferBeforeMinutes: service.bufferBeforeMinutes,
    bufferAfterMinutes: service.bufferAfterMinutes,
  };
}
