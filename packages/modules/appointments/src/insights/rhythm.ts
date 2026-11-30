// A client's own rhythm (S84, ADR-0076): when a regular is due back, from their own gaps
// between visits. A pure rule with named constants, no model and no clock, read by the
// `rebooking_due` insight (and through it by the morning drafts and the fill loop's regulars).

/** The numbers behind a client's rhythm. */
export const CLIENT_RHYTHM = {
  /** The client's own gaps count from this many visits (two gaps); fewer use the service's. */
  minVisits: 3,
  /** Only the most recent gaps: a client's habit changes. */
  recentGaps: 8,
  /** Every day count is kept within a week and a year. */
  minDays: 7,
  maxDays: 365,
  /** With two visits, the service's interval this share either side is still usual. */
  serviceBand: 0.25,
  /** Slipping starts at the range's end, never sooner than this many days after the due day. */
  slippingGraceDays: 7,
} as const;

export interface ClientRhythm {
  /** `client_median`: their own gaps (≥ 3 visits); `service`: the service's interval (2 visits). */
  basis: 'client_median' | 'service';
  /** The usual gap, in days: the due day is the last visit plus this. */
  intervalDays: number;
  /** The usual range of gaps, in days (the 25th to the 75th percentile, or the service ± 25%). */
  usualFromDays: number;
  usualToDays: number;
  /** Days after the last visit when they are past their usual range. */
  slippingDays: number;
  /** Days after the last visit when the suggestion goes (twice the interval, after slipping). */
  goneDays: number;
}

const clamp = (days: number) =>
  Math.min(CLIENT_RHYTHM.maxDays, Math.max(CLIENT_RHYTHM.minDays, Math.round(days)));

/** The `q` quantile of sorted numbers, interpolated between the two nearest. */
function quantile(sorted: readonly number[], q: number): number {
  const at = (sorted.length - 1) * q;
  const below = sorted[Math.floor(at)] ?? 0;
  const above = sorted[Math.ceil(at)] ?? below;
  return below + (above - below) * (at - Math.floor(at));
}

/**
 * The rhythm of a client whose visits were `gapDays` apart (oldest first), or `null` when there
 * is too little to go on: one visit, or two with no interval on the service. `serviceDays` is
 * the last visit's service's own `rebookAfterDays`; the client's own gaps win from 3 visits.
 */
export function clientRhythm(
  gapDays: readonly number[],
  serviceDays: number | null,
): ClientRhythm | null {
  let basis: ClientRhythm['basis'];
  let intervalDays: number;
  let usualFromDays: number;
  let usualToDays: number;
  if (gapDays.length >= CLIENT_RHYTHM.minVisits - 1) {
    const recent = [...gapDays.slice(-CLIENT_RHYTHM.recentGaps)].sort((a, b) => a - b);
    basis = 'client_median';
    intervalDays = clamp(quantile(recent, 0.5));
    usualFromDays = clamp(quantile(recent, 0.25));
    usualToDays = clamp(quantile(recent, 0.75));
  } else if (gapDays.length === 1 && serviceDays !== null) {
    basis = 'service';
    intervalDays = clamp(serviceDays);
    usualFromDays = clamp(intervalDays * (1 - CLIENT_RHYTHM.serviceBand));
    usualToDays = clamp(intervalDays * (1 + CLIENT_RHYTHM.serviceBand));
  } else {
    return null;
  }
  const slippingDays = Math.max(usualToDays, intervalDays + CLIENT_RHYTHM.slippingGraceDays);
  const goneDays = Math.max(intervalDays * 2, slippingDays + CLIENT_RHYTHM.slippingGraceDays);
  return { basis, intervalDays, usualFromDays, usualToDays, slippingDays, goneDays };
}
