import { REPORT_LIMITS, type ReportDays } from '@pepper/contracts';
import { ROUTES } from './account';

// Reports (S73, ADR-0078): the period in the address, so a period is a link the owner can keep.

/** The period asked for in `?days=`, else 30 (anything else too). */
export function reportDays(value: string | string[] | undefined): ReportDays {
  const asked = Number(Array.isArray(value) ? value[0] : value);
  return REPORT_LIMITS.periods.find((days) => days === asked) ?? REPORT_LIMITS.defaultDays;
}

/** The page for a period: 30 days is the plain address. */
export function reportsHref(days: ReportDays): string {
  return days === REPORT_LIMITS.defaultDays
    ? ROUTES.reports
    : `${ROUTES.reports}?days=${String(days)}`;
}

export const REPORT_PERIOD_LABEL: Readonly<Record<ReportDays, string>> = {
  7: '7 days',
  30: '30 days',
  90: '90 days',
};
