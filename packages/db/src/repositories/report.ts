import { REPORT_LIMITS } from '@pepper/contracts';
import { and, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import { aiActionExecutions, bookings, clientTexts, services } from '../schema.js';
import type { TenantTx } from '../tenant.js';

// Reports (S73, ADR-0078; AC-X-269…276): the rows of one period, read in the business's own
// transaction (RLS), never across businesses. The rules that turn them into numbers are the
// appointments module's (`buildReport`); here are only which rows fall in the period.

export interface ReportWindow {
  /** Inclusive. */
  from: Date;
  /** Exclusive: now, or the start of the period after. */
  to: Date;
}

/** A visit that ended in the window and went ahead (AC-X-269), with its service. */
export interface EndedVisitRow {
  serviceId: string | null;
  serviceName: string | null;
  /** The price it was booked at, else its service's (cents); `null`: unpriced. */
  priceCents: number | null;
}

/**
 * Visits whose end falls in the window and that went ahead (confirmed or completed: never a
 * cancelled one or a no-show), imported ones included, at the price booked, else the service's.
 */
export async function listEndedVisits(
  tx: TenantTx,
  window: ReportWindow,
): Promise<EndedVisitRow[]> {
  return tx
    .select({
      serviceId: bookings.serviceId,
      serviceName: services.name,
      priceCents: sql<
        number | null
      >`coalesce(${bookings.priceFromCents}, ${services.priceFromCents})`,
    })
    .from(bookings)
    .leftJoin(services, eq(services.id, bookings.serviceId))
    .where(
      and(
        gte(bookings.endsAt, window.from),
        lt(bookings.endsAt, window.to),
        inArray(bookings.status, ['confirmed', 'completed']),
      ),
    );
}

/** A visit that started in the window (AC-X-270, AC-X-275). */
export interface StartedVisitRow {
  noShow: boolean;
  asked: boolean;
  heldBack: boolean;
}

/**
 * Visits that started in the window and were not cancelled or imported, as the operator's
 * no-show rate counts them (migration 0073), with whether the early ask went (asked
 * `earlyAskMinHours` or more before the start) and whether the holdback kept it back (S78, S78.3).
 */
export async function listStartedVisits(
  tx: TenantTx,
  window: ReportWindow,
): Promise<StartedVisitRow[]> {
  return tx
    .select({
      noShow: sql<boolean>`${bookings.status} = 'no_show'`,
      // The early ask (S78) only: the day-before reminder asks to confirm too, later.
      asked: sql<boolean>`${bookings.confirmAskedAt} IS NOT NULL AND ${bookings.confirmAskedAt} <= ${bookings.startsAt} - make_interval(hours => ${REPORT_LIMITS.earlyAskMinHours}::int)`,
      heldBack: sql<boolean>`${bookings.confirmHeldBackAt} IS NOT NULL`,
    })
    .from(bookings)
    .where(
      and(
        gte(bookings.startsAt, window.from),
        lt(bookings.startsAt, window.to),
        ne(bookings.status, 'cancelled'),
        ne(bookings.source, 'import'),
      ),
    );
}

/**
 * AC-X-52's rebook rate, as the operator's (migration 0074) but in this business's transaction:
 * a past visit that went ahead whose interval (the service's, else the client's median gap from
 * 3 or more visits, held to 7–365 days) ended in the window, and of those the ones whose client
 * had a later visit booked by then (an imported later visit counts when it started by then).
 * `now` bounds which visits are past.
 */
export async function countRebooked(
  tx: TenantTx,
  window: ReportWindow & { now: Date },
): Promise<{ part: number; of: number }> {
  const { rows } = await tx.execute<{ due: number; rebooked: number }>(sql`
    WITH visits AS (
      SELECT b.id, b.client_id, b.service_id, b.starts_at
        FROM bookings b
       WHERE b.starts_at < ${window.now}
         AND (b.status = 'completed' OR (b.status = 'confirmed' AND b.ends_at <= ${window.now}))
    ), gaps AS (
      SELECT v.client_id,
             extract(epoch FROM v.starts_at - lag(v.starts_at) OVER (
               PARTITION BY v.client_id ORDER BY v.starts_at)) / 86400 AS days
        FROM visits v
    ), medians AS (
      SELECT g.client_id,
             LEAST(365, GREATEST(7, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY g.days))))
               AS days
        FROM gaps g
       WHERE g.days IS NOT NULL
       GROUP BY g.client_id
      HAVING count(*) >= 2
    ), due AS (
      SELECT v.id, v.client_id, v.starts_at,
             v.starts_at + COALESCE(s.rebook_after_days, md.days) * interval '1 day' AS due_at
        FROM visits v
        LEFT JOIN services s ON s.id = v.service_id
        LEFT JOIN medians md ON md.client_id = v.client_id
       WHERE COALESCE(s.rebook_after_days, md.days) IS NOT NULL
    )
    SELECT count(*)::integer AS due,
           count(*) FILTER (WHERE EXISTS (
             SELECT 1 FROM bookings r
              WHERE r.client_id = d.client_id AND r.id <> d.id
                AND r.status <> 'cancelled' AND r.starts_at > d.starts_at
                AND (r.starts_at <= d.due_at
                     OR (r.source <> 'import' AND r.created_at <= d.due_at))))::integer AS rebooked
      FROM due d
     WHERE d.due_at >= ${window.from} AND d.due_at < ${window.to}
  `);
  const [row] = rows;
  return { part: row?.rebooked ?? 0, of: row?.due ?? 0 };
}

/**
 * Pepper's releases of unconfirmed visits in the window that nobody undid (S78.2), and whether
 * another visit with the same staff member then took the time: booked after the release,
 * overlapping it, not cancelled and not imported (the operator's refill rule, migration 0073).
 */
export async function listReleases(
  tx: TenantTx,
  window: ReportWindow,
): Promise<{ refilled: boolean }[]> {
  return tx
    .select({
      // The released visit is named in full: a bare column inside the subquery would be `r`'s.
      refilled: sql<boolean>`EXISTS (
        SELECT 1 FROM bookings r
         WHERE r.staff_member_id = bookings.staff_member_id
           AND r.id <> bookings.id AND r.status <> 'cancelled' AND r.source <> 'import'
           AND r.created_at >= ai_action_executions.created_at
           AND r.starts_at < bookings.ends_at AND r.ends_at > bookings.starts_at
      )`,
    })
    .from(aiActionExecutions)
    .innerJoin(bookings, eq(bookings.id, aiActionExecutions.entityId))
    .where(
      and(
        eq(aiActionExecutions.action, 'booking.release'),
        eq(aiActionExecutions.status, 'done'),
        eq(aiActionExecutions.entityType, 'booking'),
        gte(aiActionExecutions.createdAt, window.from),
        lt(aiActionExecutions.createdAt, window.to),
      ),
    );
}

/**
 * Client texts that came in the window (kept 90 days) and whether Pepper settled each without
 * the owner (AC-X-276): it confirmed the visit or told the staff member (`settled`), or a person
 * sent Pepper's answer (`words_by` `ai`) to that client after the text and before their next one.
 */
export async function listReportTexts(
  tx: TenantTx,
  window: ReportWindow,
): Promise<{ settled: boolean }[]> {
  return tx
    .select({
      // The outer text is named in full: a bare column inside the subqueries would be theirs.
      settled: sql<boolean>`(client_texts.settled IS NOT NULL OR EXISTS (
        SELECT 1 FROM client_texts a
         WHERE a.client_id = client_texts.client_id AND a.direction = 'out'
           AND a.words_by = 'ai' AND a.created_at >= client_texts.created_at
           AND NOT EXISTS (
             SELECT 1 FROM client_texts n
              WHERE n.client_id = client_texts.client_id AND n.direction = 'in'
                AND (n.created_at, n.id) > (client_texts.created_at, client_texts.id)
                AND n.created_at <= a.created_at)
      ))`,
    })
    .from(clientTexts)
    .where(
      and(
        eq(clientTexts.direction, 'in'),
        gte(clientTexts.createdAt, window.from),
        lt(clientTexts.createdAt, window.to),
      ),
    );
}
