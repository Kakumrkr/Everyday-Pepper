import {
  REPORT_LIMITS,
  type ReportDays,
  type ReportNumbers,
  type ReportShare,
} from '@pepper/contracts';
import { formatMoney } from '../kit/marks.js';
import type { TrendTone } from '../kit/blocks.js';

// Reports' words (S73, ADR-0078; AC-X-269…278): each number, what it is of, how it was counted
// in one line, and its change against the period before. Pure, so the tests read the words.

/** How each number was counted, in one line (AC-X-278): the screen shows it under the number. */
export const REPORT_COUNTED = {
  revenue: 'Visits that ended in the period and went ahead, at the price booked.',
  noShows: 'Visits that started in the period, not cancelled or imported, marked no-show.',
  rebooked:
    'Visits whose usual gap ended in the period (the service’s, else the client’s own from 3 visits), rebooked by then.',
  topServices: 'By visits that went ahead in the period, then by dollars.',
  pepperFilled:
    'Booked online or by me, a freed time filled from the waitlist, or a regular back within 14 days of my nudge.',
  released:
    'Visits I released when the client didn’t confirm in time, refilled when someone then booked that time.',
  confirmAsk:
    'No-shows of visits likely to be missed that I asked 3 days ahead, against those left unasked to compare.',
  textsHandled:
    'Texts I settled without you: a confirm, a late note, or my answer you sent. Texts are kept 90 days.',
} as const;

/** A whole percent of a share; `null` with nothing to count. */
export function percentOf(share: ReportShare): number | null {
  return share.of === 0 ? null : Math.round((share.part * 100) / share.of);
}

/** "7%", or "None yet" with nothing to count. */
export function percentWords(share: ReportShare): string {
  const percent = percentOf(share);
  return percent === null ? 'None yet' : `${String(percent)}%`;
}

const plural = (count: number, one: string, many: string) =>
  `${String(count)} ${count === 1 ? one : many}`;

/** "3 of 44 visits". */
export function shareWords(share: ReportShare, one: string, many: string): string {
  return `${String(share.part)} of ${plural(share.of, one, many)}`;
}

/** "41 visits", "41 visits, 1 without a price". */
export function revenueWords(revenue: ReportNumbers['revenue']): string {
  const visits = plural(revenue.visits, 'visit', 'visits');
  return revenue.unpriced === 0 ? visits : `${visits}, ${String(revenue.unpriced)} without a price`;
}

/** "2 released, 1 refilled". */
export function releasedWords(released: ReportNumbers['released']): string {
  return `${String(released.released)} released, ${String(released.refilled)} refilled`;
}

/** What asking early did, in words (AC-X-275); `null` when it doesn't show. */
export function confirmAskWords(confirmAsk: ReportNumbers['confirmAsk']): {
  /** The no-show rate of the visits asked early. */
  value: string;
  /** Against the unasked ones', under it. */
  versus: string;
  detail: string;
  verdict: string;
} | null {
  if (confirmAsk === null) return null;
  const { asked, heldBack, lower } = confirmAsk;
  const verdict =
    lower === 'asked'
      ? 'Asked visits were missed less.'
      : lower === 'held_back'
        ? 'Unasked visits were missed less.'
        : lower === 'same'
          ? 'Both were missed as often.'
          : `Not enough visits yet to compare (${String(REPORT_LIMITS.minimumToCompare)} on each side).`;
  return {
    value: percentWords(asked),
    versus: `vs ${percentWords(heldBack)} unasked`,
    detail: `No-shows: ${shareWords(asked, 'visit', 'visits')} asked, ${shareWords(heldBack, 'visit', 'visits')} unasked.`,
    verdict,
  };
}

/** A number's change against the period before, for kit `Trend`; `null` when not compared. */
export interface ReportTrend {
  direction: 'up' | 'down' | 'none';
  tone: TrendTone;
  change: string;
  against: string;
}

type Compared = 'revenue' | 'noShows' | 'rebooked' | 'pepperFilled' | 'textsHandled';

/** How many cases each compared number stands on, and whether higher is better. */
const COMPARED: Record<
  Compared,
  { cases: (numbers: ReportNumbers) => number; better: 'higher' | 'lower' }
> = {
  revenue: { cases: (n) => n.revenue.visits, better: 'higher' },
  noShows: { cases: (n) => n.noShows.of, better: 'lower' },
  rebooked: { cases: (n) => n.rebooked.of, better: 'higher' },
  pepperFilled: { cases: (n) => n.pepperFilled.visits, better: 'higher' },
  textsHandled: { cases: (n) => n.textsHandled.of, better: 'higher' },
};

/**
 * The change of one number against the period before (AC-X-277): only from
 * `minimumToCompare` cases in both periods. Money in dollars, rates in percentage points
 * of the shown (whole) percents, so the change matches the two numbers on screen.
 */
export function reportTrend(
  key: Compared,
  current: ReportNumbers,
  previous: ReportNumbers,
  days: ReportDays,
): ReportTrend | null {
  const { cases, better } = COMPARED[key];
  if (cases(current) < REPORT_LIMITS.minimumToCompare) return null;
  if (cases(previous) < REPORT_LIMITS.minimumToCompare) return null;
  let difference: number;
  let change: (size: number) => string;
  if (key === 'revenue' || key === 'pepperFilled') {
    const cents = (n: ReportNumbers) =>
      key === 'revenue' ? n.revenue.cents : n.pepperFilled.cents;
    difference = cents(current) - cents(previous);
    change = formatMoney;
  } else {
    const percent = (n: ReportNumbers) => percentOf(n[key]) ?? 0;
    difference = percent(current) - percent(previous);
    change = (size) => `${String(size)} ${size === 1 ? 'pt' : 'pts'}`;
  }
  const gain = better === 'higher' ? difference : -difference;
  return {
    direction: difference > 0 ? 'up' : difference < 0 ? 'down' : 'none',
    tone: gain > 0 ? 'better' : gain < 0 ? 'worse' : 'neutral',
    change: change(Math.abs(difference)),
    against: `vs the ${String(days)} days before`,
  };
}

/** Whether the period has anything to count at all (else the screen's empty state). */
export function reportHasNumbers(numbers: ReportNumbers): boolean {
  return (
    numbers.revenue.visits > 0 ||
    numbers.noShows.of > 0 ||
    numbers.rebooked.of > 0 ||
    numbers.pepperFilled.visits > 0 ||
    numbers.released.released > 0 ||
    numbers.textsHandled.of > 0
  );
}
