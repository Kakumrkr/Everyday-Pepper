import {
  isQuiet,
  loadSnapshot,
  percentOf,
  forecastDays,
  QUIET_WEEK,
  type DayForecast,
  type InsightsOptions,
} from '@pepper/appointments';
import {
  addDays,
  DRAFT_LIMITS,
  formatDate,
  fromZoned,
  QUIET_DAY_LIMITS,
  RebookingDuePayloadSchema,
  TemplateIdSchema,
  toZoned,
  type QuietDayNudge,
  type TenantId,
} from '@pepper/contracts';
import { withdrawPendingProposal, type Actor } from '@pepper/core';
import {
  countPassNudgesSince,
  listDraftableRebookings,
  listPendingQuietNudges,
  QUIET_NUDGE_KEY_PREFIX,
  readInsightTenant,
  withTenant,
  type Database,
  type DraftableRebooking,
} from '@pepper/db';
import type { ToolDeps } from '../tools/tool.js';
import {
  candidatesFor,
  proposeNudges,
  type Candidate,
  type MorningDraftsOptions,
  type NudgeCounts,
} from './morning.js';

// The quiet-week pass (S85, ADR-0077; AC-X-266): right after a business's morning drafts, the
// forecast of the next two weeks names its quiet days (at most 3, nearest first), and each gets
// up to 6 rebooking nudges, one per due regular with a free time that day for their service,
// most slipping first. They are the morning's nudges in every way (the words from `write_draft`,
// every cap, an OK before anything sends), plus the day they belong to, so Home shows a day's
// nudges as one card. A day that is no longer quiet takes its waiting nudges back.

export interface QuietWeekResult extends NudgeCounts {
  /** The quiet days found this morning. */
  quietDays: number;
  /** Waiting nudges taken back because their day filled. */
  withdrawn: number;
  /** `noTime` counts each quiet day a regular was tried on and had no free time. */
}

/**
 * The quiet days that get a new card (D-4): the nearest quiet days without one, so that with
 * the cards already waiting (`carded`) there are at most `QUIET_WEEK.maxDays`.
 */
export function daysToCard(
  forecasts: readonly DayForecast[],
  carded: ReadonlySet<string>,
): DayForecast[] {
  return forecasts
    .filter((day) => isQuiet(day) && !carded.has(day.day))
    .slice(0, Math.max(0, QUIET_WEEK.maxDays - carded.size));
}

/** The day's numbers and the regular's rhythm, as the nudge carries them. */
function quietOf(day: DayForecast, candidate: Candidate): QuietDayNudge {
  const rhythm = RebookingDuePayloadSchema.parse(candidate.item.payload);
  return {
    day: day.day,
    bookedPercent: percentOf(day.bookedShare),
    forecastPercent: day.forecastShare === null ? null : percentOf(day.forecastShare),
    usualPercent: day.usualShare === null ? null : percentOf(day.usualShare),
    basis: rhythm.basis,
    intervalDays: rhythm.intervalDays,
    usualFromDays: rhythm.usualFromDays ?? null,
    usualToDays: rhythm.usualToDays ?? null,
  };
}

/**
 * Runs one business's quiet-week pass now, as `ai` (the business's AI, for its owner), after
 * its morning drafts claimed the morning; `deps` are the morning's. Nothing without a model.
 */
export async function runQuietWeekFor(
  db: Database,
  tenantId: TenantId,
  context: {
    ai: Actor;
    deps: ToolDeps;
    options: Pick<
      MorningDraftsOptions,
      'provider' | 'reserve' | 'clock' | 'draftsOf' | 'templateRuleDefaults'
    > & { insightsOf: InsightsOptions['insightsOf'] };
  },
): Promise<QuietWeekResult> {
  const { options } = context;
  const result: QuietWeekResult = {
    quietDays: 0,
    withdrawn: 0,
    drafted: 0,
    refused: 0,
    noTime: 0,
    noBudget: 0,
    failed: 0,
  };
  const provider = options.provider;
  if (provider === null) return result;
  const now = options.clock.now();
  const planned = await withTenant(db, tenantId, async (tx) => {
    const tenant = await readInsightTenant(tx);
    if (tenant === undefined || tenant.settings.suggestionsPaused) return null;
    if (tenant.settings.disabledKinds.includes('rebooking_due')) return null;
    if (tenant.mailingAddress === null) return null;
    const templateId = TemplateIdSchema.nullable().parse(tenant.templateId);
    const snapshot = await loadSnapshot(
      tx,
      {
        now: now.getTime(),
        timeZone: tenant.timeZone,
        minGapMinutes: options.insightsOf(templateId).minGapMinutes,
      },
      undefined,
      { back: QUIET_WEEK.historyWeeks * 7 + 1, ahead: QUIET_WEEK.horizonDays + 1 },
    );
    const forecasts = forecastDays(snapshot);
    // A day ahead that filled, or that nobody works any more, takes its waiting nudges back
    // (AC-X-266); tomorrow's and today's are left to their own expiry.
    const stillQuiet = new Set(forecasts.filter(isQuiet).map((day) => day.day));
    const today = toZoned(tenant.timeZone, now.getTime());
    const tomorrow = formatDate(addDays(today, 1));
    const pending = await listPendingQuietNudges(tx);
    for (const nudge of pending) {
      if (nudge.day <= tomorrow || stillQuiet.has(nudge.day)) continue;
      if (await withdrawPendingProposal(tx, nudge.targetKey, now)) result.withdrawn += 1;
    }
    const carded = new Set(
      pending.filter((nudge) => stillQuiet.has(nudge.day)).map((nudge) => nudge.day),
    );
    // At most 3 quiet days at once (D-4): those already on Home count.
    const quiet = daysToCard(forecasts, carded);
    result.quietDays = quiet.length + carded.size;
    if (quiet.length === 0) return null;
    // The day's nudges from every pass stay within the 20 a day (D-3).
    const midnight = new Date(fromZoned(tenant.timeZone, today, 0));
    const room = DRAFT_LIMITS.perBusinessPerDay - (await countPassNudgesSince(tx, midnight));
    if (room <= 0) return null;
    const regulars = await listDraftableRebookings(tx, now, DRAFT_LIMITS.perBusinessPerDay);
    if (regulars.length === 0) return null;
    let left: readonly DraftableRebooking[] = regulars;
    let budget = room;
    const plans: { day: DayForecast; candidates: Candidate[] }[] = [];
    for (const day of quiet) {
      if (budget <= 0 || left.length === 0) break;
      const candidates = await candidatesFor(tx, context.ai, {
        timeZone: tenant.timeZone,
        day: day.day,
        now,
        business: { name: tenant.name, voice: options.draftsOf(templateId).voice },
        templateRuleDefaults: options.templateRuleDefaults,
        clock: options.clock,
        result,
        items: left,
        limit: Math.min(QUIET_DAY_LIMITS.perDay, budget),
      });
      if (candidates.length === 0) continue;
      // A regular is on one card at most (D-3).
      const taken = new Set(candidates.map((each) => each.item.itemId));
      left = left.filter((each) => !taken.has(each.itemId));
      budget -= candidates.length;
      plans.push({ day, candidates });
    }
    return plans;
  });
  if (planned === null) return result;
  for (const { day, candidates } of planned) {
    await proposeNudges(db, tenantId, candidates, {
      ai: context.ai,
      deps: context.deps,
      writer: { provider, reserve: options.reserve },
      clock: options.clock,
      keyOf: (candidate) => `${QUIET_NUDGE_KEY_PREFIX}${candidate.item.itemId}.${day.day}`,
      quietOf: (candidate) => quietOf(day, candidate),
      result,
    });
    if (result.noBudget > 0) break;
  }
  return result;
}
