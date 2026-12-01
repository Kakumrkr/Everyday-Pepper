// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { ReportResponseSchema, type ReportNumbers, type ReportResponse } from '@pepper/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  confirmAskWords,
  percentWords,
  REPORT_COUNTED,
  reportHasNumbers,
  reportTrend,
} from './report-words.js';
import { Reports } from './reports.js';

// Reports (S73, AC-X-269…278): the words from the numbers, the change from 5 cases, and every
// number's counting line on screen.

afterEach(cleanup);

const NUMBERS: ReportNumbers = {
  revenue: { cents: 182_000, visits: 41, unpriced: 1 },
  noShows: { part: 3, of: 44 },
  rebooked: { part: 18, of: 25 },
  topServices: [
    {
      serviceId: '0199f0a4-7c1e-7d2a-9b3c-4d5e6f708194' as never,
      name: 'Haircut',
      visits: 22,
      cents: 99_000,
    },
    {
      serviceId: '0199f0a4-7c1e-7d2a-9b3c-4d5e6f708195' as never,
      name: 'Color touch-up',
      visits: 9,
      cents: 81_000,
    },
  ],
  pepperFilled: { cents: 54_000, visits: 9 },
  released: { released: 2, refilled: 1 },
  confirmAsk: {
    asked: { part: 1, of: 25 },
    heldBack: { part: 3, of: 6 },
    lower: 'asked',
  },
  textsHandled: { part: 7, of: 12 },
};
const ZERO: ReportNumbers = {
  revenue: { cents: 0, visits: 0, unpriced: 0 },
  noShows: { part: 0, of: 0 },
  rebooked: { part: 0, of: 0 },
  topServices: [],
  pepperFilled: { cents: 0, visits: 0 },
  released: { released: 0, refilled: 0 },
  confirmAsk: null,
  textsHandled: { part: 0, of: 0 },
};
const report = (current: ReportNumbers, previous: ReportNumbers = NUMBERS): ReportResponse =>
  ReportResponseSchema.parse({
    days: 30,
    from: '2026-10-06T15:00:00.000Z',
    to: '2026-11-05T15:00:00.000Z',
    current,
    previous,
  });

describe('the words', () => {
  it('rounds a share to a whole percent, and says so with nothing to count', () => {
    expect(percentWords({ part: 3, of: 44 })).toBe('7%');
    expect(percentWords({ part: 18, of: 25 })).toBe('72%');
    expect(percentWords({ part: 0, of: 0 })).toBe('None yet');
  });

  it('says which was missed less only with 5 visits on each side', () => {
    expect(confirmAskWords(NUMBERS.confirmAsk)).toEqual({
      value: '4%',
      versus: 'vs 50% unasked',
      detail: 'No-shows: 1 of 25 visits asked, 3 of 6 visits unasked.',
      verdict: 'Asked visits were missed less.',
    });
    expect(
      confirmAskWords({ asked: { part: 0, of: 3 }, heldBack: { part: 1, of: 2 }, lower: null })
        ?.verdict,
    ).toBe('Not enough visits yet to compare (5 on each side).');
    expect(confirmAskWords(null)).toBeNull();
  });

  it('knows a period with nothing in it', () => {
    expect(reportHasNumbers(ZERO)).toBe(false);
    expect(reportHasNumbers({ ...ZERO, textsHandled: { part: 0, of: 1 } })).toBe(true);
  });
});

describe('reportTrend (AC-X-277)', () => {
  const before: ReportNumbers = {
    ...NUMBERS,
    revenue: { cents: 170_000, visits: 38, unpriced: 0 },
    noShows: { part: 5, of: 40 },
  };

  it('compares money in dollars and rates in points, better by the number’s direction', () => {
    expect(reportTrend('revenue', NUMBERS, before, 30)).toEqual({
      direction: 'up',
      tone: 'better',
      change: '$120',
      against: 'vs the 30 days before',
    });
    // 7% against 13% (rounded as shown): down 6 points, and fewer no-shows is better.
    expect(reportTrend('noShows', NUMBERS, before, 30)).toEqual({
      direction: 'down',
      tone: 'better',
      change: '6 pts',
      against: 'vs the 30 days before',
    });
    expect(reportTrend('rebooked', NUMBERS, NUMBERS, 7)).toMatchObject({
      direction: 'none',
      tone: 'neutral',
    });
  });

  it('compares nothing from fewer than 5 cases in either period', () => {
    const few: ReportNumbers = { ...NUMBERS, textsHandled: { part: 2, of: 4 } };
    expect(reportTrend('textsHandled', few, NUMBERS, 30)).toBeNull();
    expect(reportTrend('textsHandled', NUMBERS, few, 30)).toBeNull();
  });
});

describe('<Reports>', () => {
  it('shows every number with its counting line (AC-X-278)', async () => {
    const { container } = render(<Reports report={report(NUMBERS)} emptyHref="/calendar" />);
    // The number alone carries its id, so the scorecard can point at it (S87, AC-X-281).
    expect(screen.getByTestId('report-revenue').textContent).toBe('$1,820');
    expect(screen.getByText('Booked revenue · 41 visits, 1 without a price')).toBeTruthy();
    expect(screen.getByTestId('report-no-shows').textContent).toBe('7%');
    expect(screen.getByTestId('report-rebooked').textContent).toBe('72%');
    expect(screen.getByTestId('report-pepper-filled').textContent).toBe('$540');
    expect(screen.getByTestId('report-released').textContent).toBe('2');
    expect(screen.getByText('2 released, 1 refilled')).toBeTruthy();
    expect(screen.getByTestId('report-texts').textContent).toBe('58%');
    expect(screen.getByTestId('report-confirm-ask').textContent).toBe('4%');
    expect(screen.getByText('vs 50% unasked')).toBeTruthy();
    const services = within(screen.getByRole('region', { name: 'Top services' }));
    expect(services.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      'Haircut22 visits$990',
      'Color touch-up9 visits$810',
    ]);
    // One counting line per number, each said in full.
    const counted = screen.getAllByTestId('report-counted').map((line) => line.textContent);
    expect(counted).toEqual([
      REPORT_COUNTED.revenue,
      REPORT_COUNTED.noShows,
      REPORT_COUNTED.rebooked,
      REPORT_COUNTED.topServices,
      REPORT_COUNTED.pepperFilled,
      REPORT_COUNTED.released,
      REPORT_COUNTED.textsHandled,
      REPORT_COUNTED.confirmAsk,
    ]);
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it('leaves out the asked-early comparison without a held-back visit', () => {
    render(<Reports report={report({ ...NUMBERS, confirmAsk: null })} emptyHref="/calendar" />);
    expect(screen.queryByTestId('report-confirm-ask')).toBeNull();
    expect(screen.queryByText(REPORT_COUNTED.confirmAsk)).toBeNull();
  });

  it('says what to do next in a period with nothing to count (AC-X-277)', async () => {
    const { container } = render(<Reports report={report(ZERO)} emptyHref="/calendar" />);
    expect(screen.getByText('Nothing to count in the last 30 days yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the calendar' }).getAttribute('href')).toBe(
      '/calendar',
    );
    expect((await axe.run(container)).violations).toEqual([]);
  });
});
