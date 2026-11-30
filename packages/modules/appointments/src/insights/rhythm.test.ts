import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CLIENT_RHYTHM, clientRhythm } from './rhythm.js';

// A client's own rhythm (S84, ADR-0076; AC-X-260, AC-X-261): from their gaps between visits,
// the usual interval, its range, the day they start slipping and the day the suggestion goes.

describe('clientRhythm', () => {
  it('a regular: their own median, a tight range, slipping a week after due', () => {
    // Every 3 weeks, give or take a day: the service's 6 weeks plays no part.
    expect(clientRhythm([21, 20, 22, 21, 21], 42)).toEqual({
      basis: 'client_median',
      intervalDays: 21,
      usualFromDays: 21,
      usualToDays: 21,
      slippingDays: 28,
      goneDays: 42,
    });
  });

  it('an irregular client: a wide range, slipping at its end', () => {
    expect(clientRhythm([20, 60, 30, 45, 25], null)).toEqual({
      basis: 'client_median',
      intervalDays: 30,
      usualFromDays: 25,
      usualToDays: 45,
      slippingDays: 45,
      goneDays: 60,
    });
  });

  it('a range far wider than the interval keeps the suggestion past its slipping day', () => {
    const rhythm = clientRhythm([10, 10, 60, 60, 10], null);
    expect(rhythm).toMatchObject({ intervalDays: 10, usualToDays: 60, slippingDays: 60 });
    expect(rhythm?.goneDays).toBe(60 + CLIENT_RHYTHM.slippingGraceDays);
  });

  it('reads only the most recent gaps', () => {
    const old = Array.from({ length: 20 }, () => 90);
    const recent = Array.from({ length: CLIENT_RHYTHM.recentGaps }, () => 28);
    expect(clientRhythm([...old, ...recent], null)?.intervalDays).toBe(28);
  });

  it('two visits: the service interval, with a wider range', () => {
    expect(clientRhythm([30], 40)).toEqual({
      basis: 'service',
      intervalDays: 40,
      usualFromDays: 30,
      usualToDays: 50,
      slippingDays: 50,
      goneDays: 80,
    });
  });

  it('two visits and no service interval, or one visit: nothing', () => {
    expect(clientRhythm([30], null)).toBeNull();
    expect(clientRhythm([], 28)).toBeNull();
    expect(clientRhythm([], null)).toBeNull();
  });

  it('clamps to a week and a year', () => {
    expect(clientRhythm([0, 1, 2], null)).toMatchObject({
      intervalDays: CLIENT_RHYTHM.minDays,
      usualFromDays: CLIENT_RHYTHM.minDays,
    });
    expect(clientRhythm([500, 600, 700], null)).toMatchObject({
      intervalDays: CLIENT_RHYTHM.maxDays,
      usualToDays: CLIENT_RHYTHM.maxDays,
    });
    expect(clientRhythm([300], 365)?.usualToDays).toBe(CLIENT_RHYTHM.maxDays);
  });

  it('keeps its order: range start ≤ interval ≤ range end ≤ slipping < gone (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 800 }), { maxLength: 30 }),
        fc.option(fc.integer({ min: 7, max: 365 }), { nil: null }),
        (gaps, serviceDays) => {
          const rhythm = clientRhythm(gaps, serviceDays);
          if (gaps.length === 0 || (gaps.length === 1 && serviceDays === null)) {
            expect(rhythm).toBeNull();
            return;
          }
          if (rhythm === null) throw new Error('expected a rhythm');
          const { usualFromDays, intervalDays, usualToDays, slippingDays, goneDays } = rhythm;
          for (const days of [usualFromDays, intervalDays, usualToDays]) {
            expect(Number.isInteger(days)).toBe(true);
            expect(days).toBeGreaterThanOrEqual(CLIENT_RHYTHM.minDays);
            expect(days).toBeLessThanOrEqual(CLIENT_RHYTHM.maxDays);
          }
          expect(usualFromDays).toBeLessThanOrEqual(intervalDays);
          expect(intervalDays).toBeLessThanOrEqual(usualToDays);
          expect(usualToDays).toBeLessThanOrEqual(slippingDays);
          expect(slippingDays).toBeGreaterThanOrEqual(
            intervalDays + CLIENT_RHYTHM.slippingGraceDays,
          );
          expect(slippingDays).toBeLessThan(goneDays);
          // The insights history (730 days) always reaches back past the last visit.
          expect(goneDays).toBeLessThanOrEqual(730);
        },
      ),
      { numRuns: 2_000 },
    );
  });
});
