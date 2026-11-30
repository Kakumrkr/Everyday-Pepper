import { mergeIntervals, type Interval } from '../availability/engine.js';
import { addDays, formatDate, type CivilDate } from '../availability/zoned-time.js';
import { bookingsByStaff, localDate, minutes, workingIntervals } from './providers.js';
import type { InsightBooking, InsightSnapshot } from './types.js';

// The quiet-week forecast (S85, ADR-0077; AC-X-264, AC-X-265): for each working day of the next
// two weeks, how much of it is booked now and how much it will likely be booked by the day, from
// how that same weekday filled from the same number of days out over the last 8 weeks. Pure, no
// model and no clock: the quiet-week pass loads the snapshot and turns a quiet day into nudges.

export const QUIET_WEEK = {
  /** How far ahead the forecast reads, in local days from today. */
  horizonDays: 14,
  /** Same weekdays looked back on for the fill curve. */
  historyWeeks: 8,
  /** Counted weeks needed before a forecast is made (AC-X-264). */
  minWeeks: 4,
  /** A day with a forecast is quiet under this share (D-1). */
  quietShare: 0.5,
  /** A day without a forecast is quiet when booked under this share (D-2)… */
  noHistoryShare: 0.3,
  /** …and this many days out at most. */
  noHistoryMaxDays: 7,
  /** Days out a quiet day starts at: tomorrow stays with the morning drafts. */
  minDaysOut: 2,
  /** Quiet days shown at once, nearest first (D-4). */
  maxDays: 3,
} as const;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

export interface DayForecast {
  /** The local day, `YYYY-MM-DD`. */
  day: string;
  daysOut: number;
  /** Working minutes of the active staff that day, net of time off. */
  workingMinutes: number;
  /** Share booked now, 0–1. */
  bookedShare: number;
  /** Share it will likely be booked by the day, 0–1; `null` without enough weeks. */
  forecastShare: number | null;
  /** How full this weekday usually ends up, 0–1; `null` without enough weeks. */
  usualShare: number | null;
  /** Past same weekdays the curve read. */
  weeks: number;
}

const occupiedOf = (booking: InsightBooking): Interval => ({
  start: booking.start - booking.bufferBeforeMinutes * MINUTE_MS,
  end: booking.end + booking.bufferAfterMinutes * MINUTE_MS,
});

/** Minutes of `working` that `taken` covers. */
function covered(working: readonly Interval[], taken: readonly Interval[]): number {
  const blocks = mergeIntervals(taken);
  let total = 0;
  for (const span of working) {
    for (const block of blocks) {
      const start = Math.max(span.start, block.start);
      const end = Math.min(span.end, block.end);
      if (end > start) total += end - start;
    }
  }
  return total / MINUTE_MS;
}

/** Each active staff member's working intervals on a day. */
function workingOn(snapshot: InsightSnapshot, date: CivilDate) {
  return snapshot.staff
    .filter((staff) => staff.active)
    .map((staff) => ({ staff, working: workingIntervals(snapshot.timeZone, staff, date) }));
}

/** The share of a day's working time that `taken` (by staff) covers. */
function shareOn(
  working: ReturnType<typeof workingOn>,
  taken: ReadonlyMap<string, Interval[]>,
): { workingMinutes: number; share: number } {
  let workingMinutes = 0;
  let booked = 0;
  for (const { staff, working: spans } of working) {
    workingMinutes += minutes(spans);
    booked += covered(spans, taken.get(staff.id) ?? []);
  }
  return { workingMinutes, share: workingMinutes === 0 ? 0 : Math.min(1, booked / workingMinutes) };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  // Never empty here: callers need `minWeeks` values.
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Bookings by staff that pass `keep`. */
function byStaff(
  bookings: readonly InsightBooking[],
  keep: (booking: InsightBooking) => boolean,
): Map<string, Interval[]> {
  const result = new Map<string, Interval[]>();
  for (const booking of bookings) {
    if (!keep(booking)) continue;
    const list = result.get(booking.staffMemberId) ?? [];
    list.push(occupiedOf(booking));
    result.set(booking.staffMemberId, list);
  }
  return result;
}

/**
 * The forecast of every day 1 to `QUIET_WEEK.horizonDays` days out on which someone works.
 * Imported bookings never shape the curve: their `createdAt` is the import's (AC-X-264).
 */
export function forecastDays(snapshot: InsightSnapshot): DayForecast[] {
  const today = localDate(snapshot.timeZone, snapshot.now);
  const bookedNow = bookingsByStaff(snapshot);
  const own = snapshot.bookings.filter((booking) => booking.source !== 'import');
  const pepperSince = own.reduce((first, booking) => Math.min(first, booking.createdAt), Infinity);
  // What a past day ended up with: every visit that took the time, no-shows included.
  const finalTaken = byStaff(own, (booking) => booking.status !== 'cancelled');
  const result: DayForecast[] = [];
  for (let daysOut = 1; daysOut <= QUIET_WEEK.horizonDays; daysOut += 1) {
    const date = addDays(today, daysOut);
    const now = shareOn(workingOn(snapshot, date), bookedNow);
    if (now.workingMinutes === 0) continue;
    const gains: number[] = [];
    const finals: number[] = [];
    for (let week = 1; week <= QUIET_WEEK.historyWeeks; week += 1) {
      const cutoff = snapshot.now - week * 7 * DAY_MS;
      if (cutoff < pepperSince) break;
      const working = workingOn(snapshot, addDays(date, -7 * week));
      // In the book by the cutoff: made by then, and not yet cancelled then.
      const then = shareOn(
        working,
        byStaff(
          own,
          (booking) =>
            booking.createdAt <= cutoff &&
            (booking.status !== 'cancelled' ||
              (booking.cancelledAt !== null && booking.cancelledAt > cutoff)),
        ),
      );
      if (then.workingMinutes === 0) continue;
      const final = shareOn(working, finalTaken).share;
      gains.push(Math.max(0, final - then.share));
      finals.push(final);
    }
    const enough = gains.length >= QUIET_WEEK.minWeeks;
    result.push({
      day: formatDate(date),
      daysOut,
      workingMinutes: now.workingMinutes,
      bookedShare: now.share,
      forecastShare: enough ? Math.min(1, now.share + median(gains)) : null,
      usualShare: enough ? median(finals) : null,
      weeks: gains.length,
    });
  }
  return result;
}

/** Whether a day's forecast makes it quiet (AC-X-265; D-1, D-2). */
export function isQuiet(day: DayForecast): boolean {
  if (day.daysOut < QUIET_WEEK.minDaysOut) return false;
  if (day.forecastShare !== null) return day.forecastShare < QUIET_WEEK.quietShare;
  return day.daysOut <= QUIET_WEEK.noHistoryMaxDays && day.bookedShare < QUIET_WEEK.noHistoryShare;
}

/**
 * The quiet days that get a new card (D-4): the nearest quiet days without one, so that with
 * the cards already waiting (`carded`) there are at most `QUIET_WEEK.maxDays`.
 */
export function daysToCard(
  forecasts: readonly DayForecast[],
  carded: ReadonlySet<string>,
): DayForecast[] {
  return forecasts
    .filter((day) => isQuiet(day) && !carded.has(day.day))
    .slice(0, Math.max(0, QUIET_WEEK.maxDays - carded.size));
}

/** The quiet days, nearest first, at most `QUIET_WEEK.maxDays`. */
export function quietDays(snapshot: InsightSnapshot): DayForecast[] {
  return forecastDays(snapshot).filter(isQuiet).slice(0, QUIET_WEEK.maxDays);
}

/** A share as a whole percent for the card ("40% full"): rounded down, so 49.9% is never "50%". */
export const percentOf = (share: number): number =>
  // The epsilon keeps 0.57 at 57 (0.57 × 100 is 56.99… in floating point).
  Math.max(0, Math.min(100, Math.floor(share * 100 + 1e-9)));
