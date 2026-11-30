import type { DayForecast } from '@pepper/appointments';
import { describe, expect, it } from 'vitest';
import { daysToCard } from './quiet-week.js';

// Which quiet days get a new card (S85, ADR-0077 D-4; AC-X-265): at most 3 cards at once.

const day = (date: string, daysOut: number, forecastShare = 0.3): DayForecast => ({
  day: date,
  daysOut,
  workingMinutes: 480,
  bookedShare: 0.1,
  forecastShare,
  usualShare: 0.7,
  weeks: 8,
});

const days = [
  day('2026-12-02', 2),
  day('2026-12-03', 3),
  day('2026-12-04', 4, 0.8),
  day('2026-12-05', 5),
  day('2026-12-10', 10),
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
