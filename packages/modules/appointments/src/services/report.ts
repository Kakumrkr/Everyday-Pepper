import {
  PROOF_LIMITS,
  ReportResponseSchema,
  type ReportDays,
  type ReportNumbers,
  type ReportResponse,
} from '@pepper/contracts';
import { requirePermission, systemClock, type Actor, type Clock } from '@pepper/core';
import {
  countRebooked,
  listEndedVisits,
  listReleases,
  listReportTexts,
  listStartedVisits,
  listWeekBookings,
  type ReportWindow,
  type TenantTx,
} from '@pepper/db';
import { buildReport } from '../insights/report.js';

// Reports (S73, ADR-0078; AC-X-269…277): the period back from now and the one before it, read
// in the business's own transaction when the screen asks. Owners and managers only.

const DAY_MS = 86_400_000;

/** `GET /v1/reports?days=`: the last `days` and the `days` before them. */
export async function readReportIn(
  tx: TenantTx,
  actor: Actor,
  days: ReportDays,
  options: { clock?: Clock } = {},
): Promise<ReportResponse> {
  requirePermission(actor, 'reports.read');
  const now = (options.clock ?? systemClock).now();
  const from = new Date(now.getTime() - days * DAY_MS);
  const before = new Date(from.getTime() - days * DAY_MS);
  return ReportResponseSchema.parse({
    days,
    from: from.toISOString(),
    to: now.toISOString(),
    current: await numbersOf(tx, { from, to: now }, now),
    previous: await numbersOf(tx, { from: before, to: from }, now),
  });
}

async function numbersOf(tx: TenantTx, window: ReportWindow, now: Date): Promise<ReportNumbers> {
  return buildReport({
    ended: await listEndedVisits(tx, window),
    started: await listStartedVisits(tx, window),
    rebooked: await countRebooked(tx, { ...window, now }),
    pepperBookings: await listWeekBookings(tx, {
      ...window,
      regularBackDays: PROOF_LIMITS.regularBackDays,
    }),
    releases: await listReleases(tx, window),
    texts: await listReportTexts(tx, window),
  });
}
