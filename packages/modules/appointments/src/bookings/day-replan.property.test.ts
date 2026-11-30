import type { StaffMemberId } from '@pepper/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  availableSlots,
  type ExistingBooking,
  type StaffAvailability,
} from '../availability/engine.js';
import { queryArb } from '../availability/test-arbitraries.js';
import { occupancyAt, planDayReplan, type ReplanVisit, type ReplanWorld } from './day-replan.js';

// The day re-planner never breaks a booking rule (S83, ADR-0075; AC-X-257). Any subset of the
// proposed moves, approved one by one in any order, must each be a time the availability engine
// offers (whose own property tests check every booking rule) at the moment it is approved: the
// visits approved before it at their new times, the rest at their own, itself aside. Overlaps
// are also checked naively.

/** Each run plans up to five visits, each asking the engine over two weeks. */
const RUNS = { numRuns: 1_000 };
const TIMEOUT_MS = 180_000;
const MINUTE_MS = 60_000;
const MAX_VISITS = 5;
const HOUR_MS = 3_600_000;
const COLLEAGUE = '0199f0a4-7c1e-7d2a-9b3c-4d5e6f7081aa' as StaffMemberId;

/** Most staff work 6:00–22:00 every day, active, with no notice: so colleagues are often free. */
const WIDE_DAY = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  startMinute: 6 * 60,
  endMinute: 22 * 60,
}));

const worldArb = queryArb.chain((query) =>
  fc
    .array(fc.boolean(), { minLength: query.staff.length, maxLength: query.staff.length })
    .map((wide) => ({
      ...query,
      service: { ...query.service, active: true },
      // A colleague always exists (the absent staff member's twin, who may be off too).
      staff: [
        ...query.staff,
        {
          ...query.staff[0],
          staffMemberId: COLLEAGUE,
          bookings: query.staff[0]?.bookings.slice(0, 2) ?? [],
          timeOff: [],
          busy: [],
        } as StaffAvailability,
      ].map((member, index) =>
        wide[index] === true
          ? {
              ...member,
              active: true,
              hours: WIDE_DAY,
              rules: {
                ...member.rules,
                minimumNoticeMinutes: 0,
                maximumAdvanceDays: 30,
                blackouts: [],
              },
            }
          : member,
      ),
    })),
);

const planArb = worldArb.chain((query) =>
  fc
    .record({
      starts: fc.array(
        fc.oneof(
          // On the hour, on every slot grid of a wide day.
          fc
            .integer({ min: 1, max: 48 })
            .map((hours) => Math.floor(query.now / HOUR_MS) * HOUR_MS + hours * HOUR_MS),
          fc
            .integer({ min: -2 * 288, max: 2 * 288 })
            .map((marks) => query.now + marks * 5 * MINUTE_MS),
        ),
        { minLength: 1, maxLength: MAX_VISITS },
      ),
      // Which moves are approved, and in what order.
      approved: fc.array(fc.boolean(), { minLength: MAX_VISITS, maxLength: MAX_VISITS }),
      order: fc.array(fc.integer(), { minLength: MAX_VISITS, maxLength: MAX_VISITS }),
    })
    .map(({ starts, approved, order }) => {
      const absent = query.staff[0];
      if (absent === undefined) throw new Error('queryArb gives at least one staff member');
      const visits: ReplanVisit[] = starts.map((start, index) => ({
        bookingId: `visit-${String(index)}`,
        staffMemberId: absent.staffMemberId,
        booking: occupancyAt(query.service, start),
        service: query.service,
      }));
      const world: ReplanWorld = { timeZone: query.timeZone, now: query.now, staff: query.staff };
      const approvals = visits
        .map((visit, index) => ({
          id: visit.bookingId,
          keep: approved[index],
          key: order[index] ?? 0,
        }))
        .filter((a) => a.keep === true)
        .sort((a, b) => a.key - b.key)
        .map((a) => a.id);
      return { visits, world, approvals };
    }),
);

function occupied(b: ExistingBooking): { start: number; end: number } {
  return {
    start: b.start - b.bufferBeforeMinutes * MINUTE_MS,
    end: b.end + b.bufferAfterMinutes * MINUTE_MS,
  };
}

/** Where each visit is: its own place, or its move once approved. */
type Places = Map<string, { staffMemberId: string; booking: ExistingBooking }>;

/** The world as the engine reads it with the visits at `places`, the visit `except` aside. */
function worldAt(world: ReplanWorld, places: Places, except: string): StaffAvailability[] {
  return world.staff.map((member) => ({
    ...member,
    bookings: [
      ...member.bookings,
      ...[...places]
        .filter(([id, place]) => id !== except && place.staffMemberId === member.staffMemberId)
        .map(([, place]) => place.booking),
    ],
  }));
}

describe('planDayReplan (properties)', () => {
  it(
    'proposes only moves the engine offers, for any subset approved in any order',
    () => {
      fc.assert(
        fc.property(planArb, ({ visits, world, approvals }) => {
          const plan = planDayReplan(visits, world);
          expect(plan.map((p) => p.bookingId).sort()).toEqual(
            visits.map((v) => v.bookingId).sort(),
          );
          const places: Places = new Map(
            visits.map((v) => [
              v.bookingId,
              { staffMemberId: v.staffMemberId, booking: v.booking },
            ]),
          );
          for (const id of approvals) {
            const option = plan.find((p) => p.bookingId === id)?.option;
            const visit = visits.find((v) => v.bookingId === id);
            if (option === undefined || visit === undefined) throw new Error('a lost visit');
            if (option.kind === 'ask') continue;
            if (option.kind === 'colleague') {
              expect(option.staffMemberId).not.toBe(visit.staffMemberId);
              expect(option.start).toBe(visit.booking.start);
            } else {
              expect(option.staffMemberId).toBe(visit.staffMemberId);
              expect(option.start).not.toBe(visit.booking.start);
            }
            const offered = availableSlots({
              timeZone: world.timeZone,
              now: world.now,
              from: option.start,
              to: option.start + 1,
              service: visit.service,
              staff: worldAt(world, places, id).filter(
                (m) => m.staffMemberId === option.staffMemberId,
              ),
            });
            expect(offered.map((slot) => slot.start)).toEqual([option.start]);
            places.set(id, {
              staffMemberId: option.staffMemberId,
              booking: occupancyAt(visit.service, option.start),
            });
          }
        }),
        RUNS,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'never puts two moves, or a move and a kept visit, on one staff member at once',
    () => {
      fc.assert(
        fc.property(planArb, ({ visits, world }) => {
          const plan = planDayReplan(visits, world);
          const moves = plan.flatMap((p) => {
            const visit = visits.find((v) => v.bookingId === p.bookingId);
            return p.option.kind === 'ask' || visit === undefined
              ? []
              : [
                  {
                    id: p.bookingId,
                    staff: p.option.staffMemberId,
                    at: occupied(occupancyAt(visit.service, p.option.start)),
                  },
                ];
          });
          for (const move of moves) {
            const others = [
              ...moves.filter((m) => m.id !== move.id && m.staff === move.staff).map((m) => m.at),
              ...visits
                .filter((v) => v.bookingId !== move.id && v.staffMemberId === move.staff)
                .map((v) => occupied(v.booking)),
            ];
            for (const other of others) {
              expect(move.at.start < other.end && other.start < move.at.end).toBe(false);
            }
          }
        }),
        RUNS,
      );
    },
    TIMEOUT_MS,
  );
});
