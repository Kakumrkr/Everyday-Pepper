import { fromZoned, type CivilDate } from '@pepper/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { JESS, NY, at, booking, hours, snapshot, staffMember } from './fixtures.js';
import {
  daysToCard,
  forecastDays,
  isQuiet,
  percentOf,
  QUIET_WEEK,
  quietDays,
  type DayForecast,
} from './forecast.js';
import type { InsightBooking, InsightSnapshot } from './types.js';

// The quiet-week forecast's fixtures (S85, ADR-0077; AC-X-264, AC-X-265). The backtest replays
// past weeks: the book as it stood k weeks ago forecasts a day that has since happened, and the
// forecast must land near what that day really filled.

const DAY_MS = 86_400_000;
// Monday 2026-11-30, 8:00 in New York.
const NOW = at('2026-11-30T13:00:00Z');

const civil = (iso: string): CivilDate => {
  const [year = 0, month = 0, day = 0] = iso.split('-').map(Number);
  return { year, month, day };
};
const plusDays = (date: CivilDate, days: number): CivilDate => {
  const ms = Date.UTC(date.year, date.month - 1, date.day) + days * DAY_MS;
  const d = new Date(ms);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
};
const isoOf = (date: CivilDate) =>
  `${String(date.year)}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;

/** An hour's visit on a local day at `hour`, made `leadDays` before it starts. */
function visit(
  date: CivilDate,
  hour: number,
  leadDays: number,
  overrides: Partial<InsightBooking> = {},
) {
  const start = fromZoned(NY, date, hour * 60);
  return booking(new Date(start).toISOString(), new Date(start + 3_600_000).toISOString(), {
    createdAt: start - leadDays * DAY_MS,
    ...overrides,
  });
}

/**
 * Jess works Thursdays 9–17 (8 hours). Each Thursday fills the same way, with a little noise:
 * a few hours booked two weeks ahead, a few a week ahead, and the rest in the last two days.
 */
const THURSDAY = civil('2026-12-10');
function thursdays(weeks: number): InsightBooking[] {
  const result: InsightBooking[] = [];
  for (let w = -1; w < weeks; w += 1) {
    const date = plusDays(THURSDAY, -7 * w);
    const early = 2 + (w % 2);
    const mid = 2;
    const late = 1 + (w % 3 === 0 ? 1 : 0);
    let hour = 9;
    for (const [count, lead] of [
      [early, 14],
      [mid, 6],
      [late, 1],
    ] as const) {
      for (let i = 0; i < count; i += 1) result.push(visit(date, hour++, lead));
    }
  }
  return result;
}

const shop = (overrides: Partial<InsightSnapshot> = {}) =>
  snapshot({ now: NOW, staff: [staffMember(JESS, { hours: hours([4], 9, 17) })], ...overrides });

/** The book as it stood at `asOf`: what was made by then, the past done and the rest ahead. */
function asOf(bookings: readonly InsightBooking[], instant: number): InsightSnapshot {
  return shop({
    now: instant,
    bookings: bookings
      .filter((each) => each.createdAt <= instant)
      .map((each) => ({ ...each, status: each.start < instant ? 'completed' : 'confirmed' })),
  });
}

const dayOf = (forecasts: DayForecast[], day: string) => {
  const found = forecasts.find((each) => each.day === day);
  if (found === undefined) throw new Error(`no forecast for ${day}`);
  return found;
};

describe('forecastDays', () => {
  it('reads only working days, booked share now, 1 to 14 days out', () => {
    const days = forecastDays(shop({ bookings: [visit(THURSDAY, 9, 3), visit(THURSDAY, 10, 3)] }));
    expect(days.map((each) => each.day)).toEqual(['2026-12-03', '2026-12-10']);
    expect(dayOf(days, '2026-12-10')).toMatchObject({
      daysOut: 10,
      workingMinutes: 480,
      bookedShare: 0.25,
    });
  });

  it('forecasts the booked share plus the median gain of the same weekday from the same days out', () => {
    const history = thursdays(10);
    const day = dayOf(forecastDays(asOf(history, NOW)), '2026-12-10');
    expect(day.weeks).toBe(QUIET_WEEK.historyWeeks);
    expect(day.forecastShare).not.toBeNull();
    expect(day.forecastShare ?? 0).toBeGreaterThan(day.bookedShare);
    expect(day.usualShare ?? 0).toBeGreaterThan(0.6);
  });

  // AC-X-264: replayed on past weeks, within 15 points of what each day really filled.
  it.each([
    [1, 10],
    [2, 10],
    [3, 3],
    [2, 7],
  ])('backtest: %i weeks back, %i days out, lands within 15 points', (weeksBack, daysOut) => {
    const history = thursdays(14);
    const target = plusDays(THURSDAY, -7 * weeksBack);
    const targetStart = fromZoned(NY, target, 0);
    const instant = targetStart - daysOut * DAY_MS + 8 * 3_600_000;
    const forecast = dayOf(forecastDays(asOf(history, instant)), isoOf(target));
    const actual =
      history.filter(
        (each) => isoOf(target) === new Date(each.start - 5 * 3_600_000).toISOString().slice(0, 10),
      ).length / 8;
    expect(forecast.forecastShare).not.toBeNull();
    expect(Math.abs((forecast.forecastShare ?? 0) - actual)).toBeLessThanOrEqual(0.15);
  });

  it('makes no forecast from fewer than 4 weeks on Pepper', () => {
    const day = dayOf(forecastDays(asOf(thursdays(3), NOW)), '2026-12-10');
    expect(day.forecastShare).toBeNull();
    expect(day.usualShare).toBeNull();
    expect(day.weeks).toBeLessThan(QUIET_WEEK.minWeeks);
  });

  it('never learns from imported bookings: their dates are the import’s', () => {
    const imported = thursdays(10).map((each) => ({ ...each, source: 'import' as const }));
    const day = dayOf(forecastDays(asOf(imported, NOW)), '2026-12-10');
    expect(day.forecastShare).toBeNull();
    // Still booked time: an imported visit ahead takes its hour.
    expect(day.bookedShare).toBeGreaterThan(0);
  });

  it('counts a visit cancelled after the cutoff as booked then, and a no-show as filled', () => {
    const lastWeek = plusDays(THURSDAY, -7);
    const cutoff = NOW - 7 * DAY_MS;
    const base = thursdays(10).filter(
      (each) => new Date(each.start).toISOString().slice(0, 10) !== isoOf(lastWeek),
    );
    const withLastWeek = [
      ...base,
      visit(lastWeek, 9, 14, { status: 'cancelled', cancelledAt: cutoff + DAY_MS }),
      visit(lastWeek, 10, 14, { status: 'no_show' }),
    ];
    const days = forecastDays(asOf(withLastWeek, NOW));
    expect(dayOf(days, '2026-12-10').weeks).toBe(QUIET_WEEK.historyWeeks);
  });

  it('leaves out time off and staff who are not active', () => {
    const off = { start: fromZoned(NY, THURSDAY, 0), end: fromZoned(NY, plusDays(THURSDAY, 1), 0) };
    const days = forecastDays(
      shop({
        staff: [
          staffMember(JESS, { hours: hours([4], 9, 17), timeOff: [off] }),
          staffMember('0199f0a4-7c1e-7d2a-9b3c-4d5e6f700003' as typeof JESS, {
            active: false,
            hours: hours([4], 9, 17),
          }),
        ],
      }),
    );
    expect(days.map((each) => each.day)).toEqual(['2026-12-03']);
  });

  it('keeps the forecast between the booked share and 100% (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            weekBack: fc.integer({ min: -2, max: 10 }),
            hour: fc.integer({ min: 7, max: 17 }),
            lead: fc.integer({ min: 0, max: 30 }),
            cancelled: fc.boolean(),
            imported: fc.boolean(),
          }),
          { maxLength: 60 },
        ),
        (rows) => {
          const bookings = rows.map((row) =>
            visit(plusDays(THURSDAY, -7 * row.weekBack), row.hour, row.lead, {
              ...(row.cancelled && { status: 'cancelled' as const, cancelledAt: NOW - DAY_MS }),
              ...(row.imported && { source: 'import' as const }),
            }),
          );
          for (const day of forecastDays(shop({ bookings }))) {
            expect(day.bookedShare).toBeGreaterThanOrEqual(0);
            expect(day.bookedShare).toBeLessThanOrEqual(1);
            if (day.forecastShare !== null) {
              expect(day.forecastShare).toBeGreaterThanOrEqual(day.bookedShare);
              expect(day.forecastShare).toBeLessThanOrEqual(1);
            }
          }
        },
      ),
    );
  });
});

describe('quiet days', () => {
  const day = (overrides: Partial<DayForecast>): DayForecast => ({
    day: '2026-12-10',
    daysOut: 10,
    workingMinutes: 480,
    bookedShare: 0.1,
    forecastShare: 0.4,
    usualShare: 0.8,
    weeks: 8,
    ...overrides,
  });

  it('is quiet under a 50% forecast, from 2 days out', () => {
    expect(isQuiet(day({}))).toBe(true);
    expect(isQuiet(day({ forecastShare: 0.5 }))).toBe(false);
    expect(isQuiet(day({ daysOut: 1, forecastShare: 0.1 }))).toBe(false);
    expect(isQuiet(day({ daysOut: 2 }))).toBe(true);
  });

  it('without a forecast, is quiet only when booked under 30% within 7 days', () => {
    const none = { forecastShare: null, usualShare: null, weeks: 0 };
    expect(isQuiet(day({ ...none, daysOut: 5, bookedShare: 0.2 }))).toBe(true);
    expect(isQuiet(day({ ...none, daysOut: 5, bookedShare: 0.3 }))).toBe(false);
    expect(isQuiet(day({ ...none, daysOut: 8, bookedShare: 0 }))).toBe(false);
  });

  it('gives at most 3 quiet days, nearest first', () => {
    const everyDay = shop({ staff: [staffMember(JESS)] });
    const days = quietDays(everyDay);
    expect(days.map((each) => each.day)).toEqual(['2026-12-02', '2026-12-03', '2026-12-04']);
  });

  it('says a share as a whole percent, rounded down', () => {
    expect(percentOf(0.57)).toBe(57);
    expect(percentOf(0.499)).toBe(49);
    expect(percentOf(1.2)).toBe(100);
    expect(percentOf(-0.1)).toBe(0);
  });
});

// Which quiet days get a new card (D-4; AC-X-265): at most 3 cards at once, counting those
// already waiting.
const forecastOn = (date: string, daysOut: number, forecastShare = 0.3): DayForecast => ({
  day: date,
  daysOut,
  workingMinutes: 480,
  bookedShare: 0.1,
  forecastShare,
  usualShare: 0.7,
  weeks: 8,
});

const days = [
  forecastOn('2026-12-02', 2),
  forecastOn('2026-12-03', 3),
  forecastOn('2026-12-04', 4, 0.8),
  forecastOn('2026-12-05', 5),
  forecastOn('2026-12-10', 10),
];

describe('daysToCard', () => {
  it('takes the nearest 3 quiet days', () => {
    expect(daysToCard(days, new Set()).map((d) => d.day)).toEqual([
      '2026-12-02',
      '2026-12-03',
      '2026-12-05',
    ]);
  });

  it('counts a card already waiting on a later day, so there are never 4', () => {
    expect(daysToCard(days, new Set(['2026-12-10'])).map((d) => d.day)).toEqual([
      '2026-12-02',
      '2026-12-03',
    ]);
    expect(daysToCard(days, new Set(['2026-12-02', '2026-12-03', '2026-12-10']))).toEqual([]);
  });
});
