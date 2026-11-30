import { ServiceIdSchema, StaffMemberIdSchema } from '@pepper/contracts';
import { describe, expect, it } from 'vitest';
import type { ServiceToBook, StaffAvailability } from '../availability/engine.js';
import {
  planDayReplan,
  REPLAN_LATER_DAYS,
  replanWindow,
  type ReplanVisit,
  type ReplanWorld,
} from './day-replan.js';

// The day re-planner's choices (S83, ADR-0075; AC-X-256). New York, Monday 2026-11-30; the
// shop works 9:00–17:00 every day, on 15-minute slots, with no notice and no cap.

const TZ = 'America/New_York';
const CUT = ServiceIdSchema.parse('0199f0a4-7c1e-7d2a-9b3c-4d5e6f708197');
const COLOR = ServiceIdSchema.parse('0199f0a4-7c1e-7d2a-9b3c-4d5e6f708196');
const JESS = StaffMemberIdSchema.parse('0199f0a4-7c1e-7d2a-9b3c-4d5e6f708198');
const MARCO = StaffMemberIdSchema.parse('0199f0a4-7c1e-7d2a-9b3c-4d5e6f708199');
const LEE = StaffMemberIdSchema.parse('0199f0a4-7c1e-7d2a-9b3c-4d5e6f70819a');
const t = (iso: string) => Date.parse(iso);
const NOW = t('2026-11-30T12:00:00Z'); // 7:00 am in New York
const HOUR = 3_600_000;

const cut: ServiceToBook = {
  id: CUT,
  active: true,
  durationMinutes: 60,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
};

const everyDay = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  startMinute: 9 * 60,
  endMinute: 17 * 60,
}));

function member(id: typeof JESS, extra: Partial<StaffAvailability> = {}): StaffAvailability {
  return {
    staffMemberId: id,
    active: true,
    serviceIds: [CUT],
    hours: everyDay,
    timeOff: [],
    bookings: [],
    busy: [],
    rules: {
      slotIntervalMinutes: 15,
      minimumNoticeMinutes: 0,
      maximumAdvanceDays: 60,
      maxBookingsPerDay: null,
      blackouts: [],
    },
    ...extra,
  };
}

/** Jess off all of Monday (local), with visits at the given UTC times. */
const JESS_OFF = { start: t('2026-11-30T05:00:00Z'), end: t('2026-12-01T05:00:00Z') };

function visit(bookingId: string, startIso: string, service = cut): ReplanVisit {
  const start = t(startIso);
  return {
    bookingId,
    staffMemberId: JESS,
    booking: {
      start,
      end: start + service.durationMinutes * 60_000,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
    },
    service,
  };
}

function world(staff: StaffAvailability[]): ReplanWorld {
  return { timeZone: TZ, now: NOW, staff };
}

describe('planDayReplan', () => {
  it('moves a visit to a colleague at the same time first', () => {
    const plan = planDayReplan(
      [visit('b1', '2026-11-30T15:00:00Z')],
      world([member(JESS, { timeOff: [JESS_OFF] }), member(MARCO)]),
    );
    expect(plan).toEqual([
      {
        bookingId: 'b1',
        option: { kind: 'colleague', staffMemberId: MARCO, start: t('2026-11-30T15:00:00Z') },
      },
    ]);
  });

  it('never gives one colleague two visits at the same time', () => {
    const plan = planDayReplan(
      [visit('b1', '2026-11-30T15:00:00Z'), visit('b2', '2026-11-30T15:00:00Z')],
      world([member(JESS, { timeOff: [JESS_OFF] }), member(MARCO), member(LEE)]),
    );
    const colleagues = plan.map((p) =>
      p.option.kind === 'colleague' ? p.option.staffMemberId : null,
    );
    expect(new Set(colleagues)).toEqual(new Set([MARCO, LEE]));
  });

  it('skips a colleague who doesn’t offer the service', () => {
    const plan = planDayReplan(
      [visit('b1', '2026-11-30T15:00:00Z')],
      world([member(JESS, { timeOff: [JESS_OFF] }), member(MARCO, { serviceIds: [COLOR] })]),
    );
    expect(plan[0]?.option.kind).toBe('later');
  });

  it('else offers the nearest free time with the same staff member', () => {
    // Jess is off Monday only: the nearest is Tuesday at 9:00 (the earliest after the visit
    // at Monday 10:00; Monday's hours before it are past or off).
    const plan = planDayReplan(
      [visit('b1', '2026-11-30T15:00:00Z')],
      world([member(JESS, { timeOff: [JESS_OFF] })]),
    );
    expect(plan[0]?.option).toEqual({
      kind: 'later',
      staffMemberId: JESS,
      start: t('2026-12-01T14:00:00Z'),
    });
  });

  it('gives two later visits different times', () => {
    const plan = planDayReplan(
      [visit('b1', '2026-11-30T15:00:00Z'), visit('b2', '2026-11-30T16:00:00Z')],
      world([member(JESS, { timeOff: [JESS_OFF] })]),
    );
    const starts = plan.map((p) => (p.option.kind === 'ask' ? null : p.option.start));
    expect(starts[0]).not.toBe(starts[1]);
    expect(Math.abs((starts[0] ?? 0) - (starts[1] ?? 0))).toBeGreaterThanOrEqual(HOUR);
  });

  it('asks the client when nobody is free within the search', () => {
    const plan = planDayReplan(
      [visit('b1', '2026-11-30T15:00:00Z')],
      world([
        member(JESS, {
          timeOff: [{ start: JESS_OFF.start, end: NOW + (REPLAN_LATER_DAYS + 1) * 24 * HOUR }],
        }),
      ]),
    );
    expect(plan).toEqual([{ bookingId: 'b1', option: { kind: 'ask' } }]);
  });

  it('keeps the other visits’ own times taken, so any subset fits', () => {
    // Jess is off 10:00–11:00 only, over b1; b2 at 11:00 stays. b1's nearest is not on b2.
    const plan = planDayReplan(
      [visit('b1', '2026-11-30T15:00:00Z'), visit('b2', '2026-11-30T16:00:00Z')],
      world([
        member(JESS, {
          timeOff: [{ start: t('2026-11-30T15:00:00Z'), end: t('2026-11-30T16:00:00Z') }],
        }),
      ]),
    );
    const first = plan.find((p) => p.bookingId === 'b1')?.option;
    expect(first?.kind).toBe('later');
    if (first?.kind !== 'later') return;
    expect(
      first.start + HOUR <= t('2026-11-30T16:00:00Z') || first.start >= t('2026-11-30T17:00:00Z'),
    ).toBe(true);
  });

  it('plans in start order whatever order the visits come in', () => {
    const visits = [visit('b2', '2026-11-30T16:00:00Z'), visit('b1', '2026-11-30T15:00:00Z')];
    const plan = planDayReplan(
      visits,
      world([member(JESS, { timeOff: [JESS_OFF] }), member(MARCO)]),
    );
    expect(plan.map((p) => p.bookingId)).toEqual(['b1', 'b2']);
  });
});

describe('replanWindow', () => {
  it('runs from now to the end of tomorrow in the business’s zone', () => {
    expect(replanWindow(TZ, NOW)).toEqual({ from: NOW, to: t('2026-12-02T05:00:00Z') });
  });

  it('counts local days across a DST change', () => {
    // Sunday 2026-11-01 is the change in New York: tomorrow's end is 5:00 UTC, not 4:00.
    expect(replanWindow(TZ, t('2026-10-31T16:00:00Z')).to).toBe(t('2026-11-02T05:00:00Z'));
  });
});
