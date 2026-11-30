import {
  planTimeOffReplanIn,
  type DayReplanItem,
  type TemplateRuleDefaultsOf,
} from '@pepper/appointments';
import { UserIdSchema, type TimeOff } from '@pepper/contracts';
import { proposeForBusiness, type Actor } from '@pepper/core';
import { listMemberships, type TenantTx } from '@pepper/db';
import { replanVisit } from '../tools/catalog/replan.js';
import { toolRefusalOf } from '../tools/errors.js';
import { writeRunner } from '../tools/runner.js';
import type { ToolDeps } from '../tools/tool.js';

// The day re-planner's cards (S83, ADR-0075; AC-X-256): a staff member's new time off covers
// visits booked today or tomorrow, so the time off's own transaction asks the domain's planner
// what to do with each and stores one card per visit, waiting for an owner or manager. It never
// moves or messages anyone itself. A card that can't be made rolls back only itself, never the
// time off.

export interface DayReplanResult {
  /** The visits the time off covers today or tomorrow. */
  visits: number;
  /** The cards now waiting, one per visit. */
  cards: number;
}

/** One visit's card's payload: the visit as planned, and what the planner chose. */
function payloadOf(timeOff: TimeOff, item: DayReplanItem) {
  const { option } = item;
  return {
    bookingId: item.bookingId,
    timeOffId: timeOff.id,
    startsAt: item.startsAt.toISOString(),
    staffMemberId: item.staffMemberId,
    option:
      option.kind === 'ask'
        ? { kind: 'ask' as const }
        : option.kind === 'colleague'
          ? {
              kind: 'colleague' as const,
              staffMemberId: option.staffMemberId,
              startsAt: new Date(option.start).toISOString(),
            }
          : { kind: 'later' as const, startsAt: new Date(option.start).toISOString() },
  };
}

/**
 * Proposes the re-plan cards for `timeOff` in its own transaction `tx`, as the business's AI for
 * its owner; nobody requested them, so owners and managers decide. Idempotent by time off and
 * visit. `deps.actor` is whoever added the time off; the dry runs run as the AI.
 */
export async function proposeDayReplanIn(
  tx: TenantTx,
  deps: ToolDeps,
  timeOff: TimeOff,
  options: {
    templateRuleDefaults?: TemplateRuleDefaultsOf;
    /** Told about a failure that isn't the domain refusing a card, so the app can log it. */
    onUnexpected?: (error: unknown) => void;
  } = {},
): Promise<DayReplanResult> {
  const plan = await planTimeOffReplanIn(
    tx,
    { ...timeOff, startsAt: new Date(timeOff.startsAt), endsAt: new Date(timeOff.endsAt) },
    { now: deps.clock.now().getTime(), templateRuleDefaults: options.templateRuleDefaults },
  );
  if (plan.length === 0) return { visits: 0, cards: 0 };
  const owner = (await listMemberships(tx)).find((member) => member.role === 'owner');
  if (owner === undefined) return { visits: plan.length, cards: 0 };
  const ai: Actor = {
    context: {
      tenantId: deps.actor.context.tenantId,
      userId: UserIdSchema.parse(owner.userId),
      role: 'owner',
    },
    requestId: deps.actor.requestId,
    via: 'ai',
  };
  // The planner's choice is the domain's: the dial decides nothing here (every card asks).
  const aiDeps: ToolDeps = { ...deps, actor: ai, autonomy: { templateDefaults: {} } };
  let cards = 0;
  for (const item of plan) {
    const payload = payloadOf(timeOff, item);
    try {
      await tx.transaction((savepoint) =>
        proposeForBusiness(
          savepoint,
          ai,
          writeRunner(replanVisit, aiDeps, payload).runner,
          {
            payload,
            idempotencyKey: `replan.${timeOff.id}.${item.bookingId}`,
            explanation: {
              requestMessageId: null,
              steps: [{ tool: 'day_replan', input: { option: item.option.kind } }],
              facts: [],
              alternatives: [],
            },
            // The client's own name is in the card, and it came from outside the team.
            untrustedContext: true,
          },
          { clock: deps.clock },
        ),
      );
      cards += 1;
    } catch (error) {
      // The domain refusing one card (no email for the client, the slot just went) is an
      // answer: that visit stays for the calendar. Anything else is logged by the app.
      if (toolRefusalOf(error).code === 'internal') options.onUnexpected?.(error);
    }
  }
  return { visits: plan.length, cards };
}
