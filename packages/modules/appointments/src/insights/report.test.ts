import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { WeekBooking } from './proof.js';
import {
  buildReport,
  confirmAsk,
  topServices,
  type EndedVisit,
  type ReportRows,
  type StartedVisit,
} from './report.js';

// Reports (S73, AC-X-269…276). Expected sums are written out by hand, not recomputed.

const CUT = '00000000-0000-4000-8000-000000000001';
const COLOR = '00000000-0000-4000-8000-000000000002';
const BROWS = '00000000-0000-4000-8000-000000000003';
const LASHES = '00000000-0000-4000-8000-000000000004';

const ended = (serviceId: string | null, name: string | null, priceCents: number | null) =>
  ({ serviceId, serviceName: name, priceCents }) satisfies EndedVisit;
const started = (overrides: Partial<StartedVisit> = {}): StartedVisit => ({
  noShow: false,
  asked: false,
  heldBack: false,
  ...overrides,
});
const times = <T>(n: number, row: T): T[] => Array.from({ length: n }, () => row);
const pepper = (overrides: Partial<WeekBooking>): WeekBooking => ({
  id: 'b',
  clientId: 'c',
  source: 'team',
  priceCents: 5000,
  filled: false,
  nudged: false,
  ...overrides,
});
const empty: ReportRows = {
  ended: [],
  started: [],
  rebooked: { part: 0, of: 0 },
  pepperBookings: [],
  releases: [],
  texts: [],
};

describe('buildReport', () => {
  it('sums the fixture into the eight numbers', () => {
    const report = buildReport({
      ended: [
        ended(CUT, 'Haircut', 4500),
        ended(CUT, 'Haircut', 4500),
        ended(COLOR, 'Color', 12000),
        // An unpriced visit: counted as a visit, not in the dollars.
        ended(BROWS, 'Brows', null),
      ],
      started: [
        started({ noShow: true }),
        started(),
        started({ asked: true }),
        started({ heldBack: true, noShow: true }),
      ],
      rebooked: { part: 6, of: 10 },
      pepperBookings: [
        pepper({ id: 'p1', clientId: 'c1', source: 'booking_page', priceCents: 4500 }),
        pepper({ id: 'p2', clientId: 'c2', filled: true, priceCents: 12000 }),
        // The owner's own booking: not Pepper's.
        pepper({ id: 'p3', clientId: 'c3', priceCents: 9900 }),
      ],
      releases: [{ refilled: true }, { refilled: false }, { refilled: true }],
      texts: [{ settled: true }, { settled: false }, { settled: true }, { settled: true }],
    });
    expect(report).toEqual({
      revenue: { cents: 21_000, visits: 4, unpriced: 1 },
      noShows: { part: 2, of: 4 },
      rebooked: { part: 6, of: 10 },
      topServices: [
        { serviceId: CUT, name: 'Haircut', visits: 2, cents: 9000 },
        { serviceId: COLOR, name: 'Color', visits: 1, cents: 12_000 },
        { serviceId: BROWS, name: 'Brows', visits: 1, cents: 0 },
      ],
      pepperFilled: { cents: 16_500, visits: 2 },
      released: { released: 3, refilled: 2 },
      confirmAsk: {
        asked: { part: 0, of: 1 },
        heldBack: { part: 1, of: 1 },
        lower: null,
      },
      textsHandled: { part: 3, of: 4 },
    });
  });

  it('is all zeros for a period with nothing in it', () => {
    expect(buildReport(empty)).toEqual({
      revenue: { cents: 0, visits: 0, unpriced: 0 },
      noShows: { part: 0, of: 0 },
      rebooked: { part: 0, of: 0 },
      topServices: [],
      pepperFilled: { cents: 0, visits: 0 },
      released: { released: 0, refilled: 0 },
      confirmAsk: null,
      textsHandled: { part: 0, of: 0 },
    });
  });

  it('never counts a part above its whole (property)', () => {
    const row = fc.record({ noShow: fc.boolean(), asked: fc.boolean(), heldBack: fc.boolean() });
    fc.assert(
      fc.property(
        fc.array(row),
        fc.array(fc.record({ refilled: fc.boolean() })),
        fc.array(fc.record({ settled: fc.boolean() })),
        (startedRows, releases, texts) => {
          const report = buildReport({ ...empty, started: startedRows, releases, texts });
          expect(report.noShows.part).toBeLessThanOrEqual(report.noShows.of);
          expect(report.released.refilled).toBeLessThanOrEqual(report.released.released);
          expect(report.textsHandled.part).toBeLessThanOrEqual(report.textsHandled.of);
          const ask = report.confirmAsk;
          if (ask !== null) {
            expect(ask.asked.of + ask.heldBack.of).toBeLessThanOrEqual(startedRows.length);
          }
        },
      ),
    );
  });
});

describe('topServices (AC-X-272)', () => {
  it('takes the 3 with the most visits, then the most dollars, then by name', () => {
    expect(
      topServices([
        ended(LASHES, 'Lashes', 9000),
        ended(BROWS, 'Brows', 3000),
        ended(BROWS, 'Brows', 3000),
        ended(COLOR, 'Color', 12_000),
        ended(CUT, 'Haircut', 4500),
        ended(CUT, 'Haircut', 4500),
        // No service: left out.
        ended(null, null, 2000),
      ]).map((service) => service.name),
    ).toEqual(['Haircut', 'Brows', 'Color']);
    // Same visits and dollars: by name.
    expect(
      topServices([ended(LASHES, 'Lashes', 100), ended(BROWS, 'Brows', 100)]).map(
        (service) => service.name,
      ),
    ).toEqual(['Brows', 'Lashes']);
  });
});

describe('confirmAsk (AC-X-275)', () => {
  it('is not shown without a held-back visit', () => {
    expect(confirmAsk(times(9, started({ asked: true })))).toBeNull();
  });

  it('leaves out a held-back visit asked after the switch went off', () => {
    expect(
      confirmAsk([
        started({ heldBack: true, asked: true, noShow: true }),
        started({ heldBack: true }),
        started({ asked: true, noShow: true }),
      ]),
    ).toEqual({ asked: { part: 1, of: 1 }, heldBack: { part: 0, of: 1 }, lower: null });
  });

  it('says which is lower only from 5 visits on each side', () => {
    const askedFive = [
      ...times(4, started({ asked: true })),
      started({ asked: true, noShow: true }),
    ];
    const heldFour = [
      ...times(2, started({ heldBack: true })),
      ...times(2, started({ heldBack: true, noShow: true })),
    ];
    expect(confirmAsk([...askedFive, ...heldFour])?.lower).toBeNull();
    const heldFive = [...heldFour, started({ heldBack: true })];
    // 1 of 5 asked against 2 of 5 held back.
    expect(confirmAsk([...askedFive, ...heldFive])).toEqual({
      asked: { part: 1, of: 5 },
      heldBack: { part: 2, of: 5 },
      lower: 'asked',
    });
  });

  it('compares the rates exactly, without rounding', () => {
    // 2 of 6 (33.3%) against 1 of 3… made to 5+: 2 of 6 against 2 of 6 is the same.
    const asked = [
      ...times(4, started({ asked: true })),
      ...times(2, started({ asked: true, noShow: true })),
    ];
    const held = [
      ...times(4, started({ heldBack: true })),
      ...times(2, started({ heldBack: true, noShow: true })),
    ];
    expect(confirmAsk([...asked, ...held])?.lower).toBe('same');
    // 1 of 5 held back against 2 of 6 asked: held back lower.
    const heldLower = [
      ...times(4, started({ heldBack: true })),
      started({ heldBack: true, noShow: true }),
    ];
    expect(confirmAsk([...asked, ...heldLower])?.lower).toBe('held_back');
  });
});
