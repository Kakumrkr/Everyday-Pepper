import { z } from 'zod';
import { ServiceIdSchema } from './appointments.js';
import { UtcDateTimeSchema } from './time.js';

// Reports (S73, ADR-0078; AC-X-269…278): the business's five numbers (booked revenue, the
// no-show rate, the rebook rate, top services, dollars Pepper filled) and Phase 18's (visits
// released and refilled, no-shows of visits asked early against held-back ones, client texts
// handled without the owner), over a period back from now, with the same numbers for the
// period before. Counts and service names, never a client's: owners and managers read them (`reports.read`).

export const REPORT_LIMITS = {
  /** The periods an owner can pick, in days back from now; the first shown is `defaultDays`. */
  periods: [7, 30, 90],
  defaultDays: 30,
  /** Top services shown. */
  topServices: 3,
  /** A number is compared with the period before, and asked with held back, from this many cases on each side. */
  minimumToCompare: 5,
  /**
   * A visit counts as asked early (S78's ask, 72 h ahead, kept out of the night: 60 h or more)
   * when it was asked at least this many hours before it started; the day-before reminder,
   * which also asks to confirm, lands 36 h ahead at most.
   */
  earlyAskMinHours: 48,
} as const;

export const ReportDaysSchema = z.union([z.literal(7), z.literal(30), z.literal(90)]);
export type ReportDays = z.infer<typeof ReportDaysSchema>;

const count = z.number().int().nonnegative();

/** A share of a whole: `part` of `of`. Responses strip what isn't here, so nothing more leaves. */
export const ReportShareSchema = z
  .object({ part: count, of: count })
  .refine((share) => share.part <= share.of, 'A part is never more than its whole');
export type ReportShare = z.infer<typeof ReportShareSchema>;

export const TopServiceSchema = z.object({
  serviceId: ServiceIdSchema,
  name: z.string().min(1),
  visits: count,
  cents: count,
});
export type TopService = z.infer<typeof TopServiceSchema>;

/** One period's numbers. */
export const ReportNumbersSchema = z.object({
  /** Visits that ended in the period and went ahead, at the price booked (AC-X-269). */
  revenue: z.object({ cents: count, visits: count, unpriced: count }),
  /** Visits that started in the period, marked no-show, of all that weren't cancelled (AC-X-270). */
  noShows: ReportShareSchema,
  /** Visits whose rebook interval ended in the period, rebooked by then (AC-X-271). */
  rebooked: ReportShareSchema,
  /** Up to `REPORT_LIMITS.topServices` (AC-X-272). */
  topServices: z.array(TopServiceSchema).max(REPORT_LIMITS.topServices),
  /** The week card's rule over the period (AC-X-273). */
  pepperFilled: z.object({ cents: count, visits: count }),
  /** Releases in the period, and those whose time another visit took (AC-X-274). */
  released: z.object({ released: count, refilled: count }),
  /** No-shows of visits asked early and of held-back ones; `null` with no held-back visit (AC-X-275). */
  confirmAsk: z
    .object({
      asked: ReportShareSchema,
      heldBack: ReportShareSchema,
      /** Which had the lower no-show rate, from `minimumToCompare` visits on each side; else `null`. */
      lower: z.enum(['asked', 'held_back', 'same']).nullable(),
    })
    .nullable(),
  /** Client texts that came in the period, settled without the owner (AC-X-276). */
  textsHandled: ReportShareSchema,
});
export type ReportNumbers = z.infer<typeof ReportNumbersSchema>;

export const ReportResponseSchema = z.object({
  days: ReportDaysSchema,
  /** The period: `from` is `days` before `to` (now). */
  from: UtcDateTimeSchema,
  to: UtcDateTimeSchema,
  current: ReportNumbersSchema,
  /** The same numbers for the `days` before `from`. */
  previous: ReportNumbersSchema,
});
export type ReportResponse = z.infer<typeof ReportResponseSchema>;

/** `GET /v1/reports?days=`: the period, 30 when not given. */
export const ReportQuerySchema = z
  .object({
    days: z.coerce.number().pipe(ReportDaysSchema).default(REPORT_LIMITS.defaultDays),
  })
  .strict();
