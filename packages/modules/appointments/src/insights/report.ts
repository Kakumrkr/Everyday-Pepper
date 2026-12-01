import {
  REPORT_LIMITS,
  ServiceIdSchema,
  type ReportNumbers,
  type ReportShare,
  type TopService,
} from '@pepper/contracts';
import { buildWeekValue, type WeekBooking } from './proof.js';

// Reports (S73, ADR-0078; AC-X-269…276): one period's numbers, a pure function of the rows the
// service reads, like the week card. No clock, no database: the tests feed fixtures and compare
// the sums.

/** A visit that ended in the period and went ahead (confirmed or completed). */
export interface EndedVisit {
  serviceId: string | null;
  serviceName: string | null;
  /** The price it was booked at, else its service's (cents); `null`: unpriced. */
  priceCents: number | null;
}

/** A visit that started in the period, not cancelled and not imported. */
export interface StartedVisit {
  noShow: boolean;
  /** The early ask went (S78): `confirm_asked_at`. */
  asked: boolean;
  /** The holdback kept it from the early ask (S78.3): `confirm_held_back_at`. */
  heldBack: boolean;
}

export interface ReportRows {
  ended: readonly EndedVisit[];
  started: readonly StartedVisit[];
  /** AC-X-52's counts, from the database (the interval needs every past visit). */
  rebooked: ReportShare;
  /** The week card's rows over the period (`listWeekBookings`). */
  pepperBookings: readonly WeekBooking[];
  /** Each release in the period, and whether its time was taken again. */
  releases: readonly { refilled: boolean }[];
  /** Each client text that came in the period, and whether Pepper settled it. */
  texts: readonly { settled: boolean }[];
}

const shareOf = <T>(rows: readonly T[], counts: (row: T) => boolean): ReportShare => ({
  part: rows.filter(counts).length,
  of: rows.length,
});

/** One period's numbers (AC-X-269…276). */
export function buildReport(rows: ReportRows): ReportNumbers {
  let cents = 0;
  let unpriced = 0;
  for (const visit of rows.ended) {
    if (visit.priceCents === null) unpriced += 1;
    else cents += visit.priceCents;
  }
  const pepper = buildWeekValue(rows.pepperBookings, new Map());
  return {
    revenue: { cents, visits: rows.ended.length, unpriced },
    noShows: shareOf(rows.started, (visit) => visit.noShow),
    rebooked: rows.rebooked,
    topServices: topServices(rows.ended),
    pepperFilled: { cents: pepper.valueCents, visits: pepper.visitsBooked },
    released: {
      released: rows.releases.length,
      refilled: rows.releases.filter((release) => release.refilled).length,
    },
    confirmAsk: confirmAsk(rows.started),
    textsHandled: shareOf(rows.texts, (text) => text.settled),
  };
}

/** Most visits first, then most dollars, then by name (AC-X-272); visits without a service left out. */
export function topServices(ended: readonly EndedVisit[]): TopService[] {
  const byService = new Map<string, TopService>();
  for (const visit of ended) {
    if (visit.serviceId === null || visit.serviceName === null) continue;
    const seen = byService.get(visit.serviceId) ?? {
      serviceId: ServiceIdSchema.parse(visit.serviceId),
      name: visit.serviceName,
      visits: 0,
      cents: 0,
    };
    seen.visits += 1;
    seen.cents += visit.priceCents ?? 0;
    byService.set(visit.serviceId, seen);
  }
  return [...byService.values()]
    .sort((a, b) => b.visits - a.visits || b.cents - a.cents || a.name.localeCompare(b.name))
    .slice(0, REPORT_LIMITS.topServices);
}

/**
 * Asked early (asked, never held back) against held back (held back, never asked): a visit held
 * back and later asked once the switch went off is in neither (ADR-0071 item 22). `null` with no
 * held-back visit; which is lower only from `minimumToCompare` visits on each side (AC-X-275).
 */
export function confirmAsk(started: readonly StartedVisit[]): ReportNumbers['confirmAsk'] {
  const asked = shareOf(
    started.filter((visit) => visit.asked && !visit.heldBack),
    (visit) => visit.noShow,
  );
  const heldBack = shareOf(
    started.filter((visit) => visit.heldBack && !visit.asked),
    (visit) => visit.noShow,
  );
  if (heldBack.of === 0) return null;
  const enough =
    asked.of >= REPORT_LIMITS.minimumToCompare && heldBack.of >= REPORT_LIMITS.minimumToCompare;
  if (!enough) return { asked, heldBack, lower: null };
  // Compared without division: a/b < c/d when a·d < c·b (whole numbers, nothing rounds).
  const askedSide = asked.part * heldBack.of;
  const heldSide = heldBack.part * asked.of;
  const lower = askedSide < heldSide ? 'asked' : askedSide > heldSide ? 'held_back' : 'same';
  return { asked, heldBack, lower };
}
