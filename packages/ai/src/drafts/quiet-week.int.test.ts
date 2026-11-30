import {
  ClientIdSchema,
  PLATFORM_DRAFTS,
  ServiceIdSchema,
  StaffMemberIdSchema,
  type MembershipRole,
} from '@pepper/contracts';
import { changeFeedSettings, getProposal, listPendingProposals, type Actor } from '@pepper/core';
import { createBooking, runInsightsFor } from '@pepper/appointments';
import {
  countPassNudgesSince,
  listWaitingFeedItems,
  optOutClientEmail,
  withTenant,
  type Database,
} from '@pepper/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedEvalWorld, type EvalWorld, type WorldSeed } from '../evals/world.js';
import { ScriptedProvider, scriptedResponse } from '../scripted-provider.js';
import { approveToolProposal } from '../tools/registry.js';
import { OUTBOX_KEY, startTestDatabase, type TestDatabase } from '../tools/test-support.js';
import type { ToolDeps } from '../tools/tool.js';
import { runMorningDraftsFor, type MorningDraftsOptions } from './morning.js';
import { runQuietWeekFor } from './quiet-week.js';

// The quiet-week pass end to end (S85, ADR-0077; AC-X-266) on Postgres, with the model
// scripted. Juniper is new on Pepper (no 4 weeks of history), so a day is quiet when under 30%
// booked within a week: Wednesday to Friday are, and Sara, the one due regular with an email,
// is offered a time on the nearest of them, waiting for an OK like every nudge.

let database: TestDatabase;
let db: Database;

beforeAll(async () => {
  database = await startTestDatabase();
  db = database.app.db;
});

afterAll(async () => {
  await database.stop();
});

// Monday 2 November 2026, 07:30 in New York.
const MORNING = '2026-11-02T12:30:00.000Z';
const BASE_URL = 'https://app.pepper.test';
const BODY =
  'Hi Sara,\n\nIt has been about five weeks since your last haircut with Jess. We would love to see you again; there is an opening below.';

const draftAnswer = () =>
  scriptedResponse({
    toolCalls: [
      {
        id: 'call_1',
        name: 'write_draft',
        arguments: JSON.stringify({ subject: 'Time for a trim?', body: BODY }),
      },
    ],
    usage: { inputTokens: 420, cachedInputTokens: 0, outputTokens: 80 },
  });

const world = (seed: Partial<WorldSeed> = {}) =>
  seedEvalWorld(
    db,
    'juniper_feed',
    { now: new Date(MORNING), timeZone: 'America/New_York' },
    { facts: [], memoryPaused: false, ...seed },
  );

function optionsFor(w: EvalWorld, provider: ScriptedProvider | null): MorningDraftsOptions {
  return {
    provider,
    clock: w.clock,
    reserve: () => Promise.resolve({ state: 'ok', settle: () => Promise.resolve() }),
    emails: { baseUrl: BASE_URL, outboxKey: OUTBOX_KEY },
    draftsOf: () => PLATFORM_DRAFTS,
    insightsOf: () => ({
      enabled: ['rebooking_due', 'schedule_gaps', 'no_show_pattern', 'staff_overload'],
      minGapMinutes: 60,
    }),
  };
}

const depsAs = (w: EvalWorld, role: MembershipRole): ToolDeps => ({
  db,
  actor: w.actorFor(role),
  clock: w.clock,
  autonomy: { templateDefaults: {} },
  emails: { baseUrl: BASE_URL, outboxKey: OUTBOX_KEY },
});

/** The quiet-week pass as the morning runs it: the business's AI, for its owner. */
async function quietWeek(w: EvalWorld, provider: ScriptedProvider | null) {
  const ai: Actor = { ...w.actorFor('owner'), via: 'ai' };
  // The insights first, as the morning pass runs them, so Sara is due.
  await runInsightsFor(db, w.tenantId, {
    clock: w.clock,
    insightsOf: optionsFor(w, null).insightsOf,
  });
  return runQuietWeekFor(db, w.tenantId, {
    ai,
    deps: { ...depsAs(w, 'owner'), actor: ai },
    options: optionsFor(w, provider),
  });
}

const nudges = async (w: EvalWorld, role: MembershipRole = 'owner') =>
  (await listPendingProposals(db, w.actorFor(role), { clock: w.clock })).filter(
    (proposal) => proposal.tool === 'send_rebooking_nudge',
  );

/** Six haircuts on Wednesday the 4th (9:00, 10:15, 11:30 with Jess and Marco): over 30%. */
async function fillWednesday(w: EvalWorld) {
  const times = ['14:00', '15:15', '16:30'];
  for (const staff of ['{{staff:jess}}', '{{staff:marco}}']) {
    for (const time of times) {
      await createBooking(
        db,
        w.actorFor('owner'),
        {
          clientId: ClientIdSchema.parse(w.placeholders.get('{{client:ana}}')),
          serviceId: ServiceIdSchema.parse(w.placeholders.get('{{service:haircut}}')),
          staffMemberId: StaffMemberIdSchema.parse(w.placeholders.get(staff)),
          startsAt: `2026-11-04T${time}:00.000Z`,
          notifyClient: false,
        },
        { clock: w.clock },
      );
    }
  }
}

describe('AC-X-266: a quiet day offers its times to due regulars, waiting for an OK', () => {
  it('proposes a nudge for the nearest quiet day, tagged with its day and numbers', async () => {
    const w = await world();
    const result = await quietWeek(w, new ScriptedProvider([draftAnswer()]));
    expect(result).toMatchObject({ quietDays: 3, drafted: 1, refused: 0, failed: 0, withdrawn: 0 });
    const [nudge] = await nudges(w);
    expect(nudge).toMatchObject({
      action: 'message.rebooking_nudge',
      requestedByUserId: null,
      payload: {
        clientId: w.placeholders.get('{{client:sara}}'),
        quiet: { day: '2026-11-04', bookedPercent: 0, forecastPercent: null, usualPercent: null },
      },
      preview: {
        emails: [{ template: 'rebooking_nudge', clientId: w.placeholders.get('{{client:sara}}') }],
        after: { date: '2026-11-04', quietDay: '2026-11-04', quietBooked: 0, quietForecast: null },
      },
    });
    // The manager decides it too; staff neither see nor decide it.
    expect((await nudges(w, 'manager')).map((p) => p.id)).toEqual([nudge?.id]);
    expect(await nudges(w, 'staff')).toEqual([]);
    // Linked to Sara's suggestion, like a morning draft.
    const waiting = await withTenant(db, w.tenantId, (tx) => listWaitingFeedItems(tx));
    expect(waiting).toMatchObject([{ kind: 'rebooking_due', actionProposalId: nudge?.id }]);
    // It counts in the day's 20 nudges (D-3).
    const since = new Date(Date.parse(MORNING) - 60 * 60_000);
    expect(await withTenant(db, w.tenantId, (tx) => countPassNudgesSince(tx, since))).toBe(1);
  });

  it('is one card a day: a second run adds nothing, and Sara is not asked again', async () => {
    const w = await world();
    await quietWeek(w, new ScriptedProvider([draftAnswer()]));
    const again = await quietWeek(w, new ScriptedProvider([]));
    expect(again).toMatchObject({ drafted: 0, quietDays: 3 });
    w.clock.advanceBy(24 * 60 * 60_000);
    const morning = await runMorningDraftsFor(
      db,
      w.tenantId,
      optionsFor(w, new ScriptedProvider([])),
    );
    // Every proposal lasts a day: the card is gone, and Sara is not asked again in her interval.
    expect(morning).toMatchObject({ outcome: 'ran', drafted: 0 });
    expect(await nudges(w)).toEqual([]);
  });

  it('sends exactly the approved email, and only after the tap', async () => {
    const w = await world();
    await quietWeek(w, new ScriptedProvider([draftAnswer()]));
    const [nudge] = await nudges(w);
    if (nudge === undefined) throw new Error('no nudge');
    const approved = await approveToolProposal(depsAs(w, 'manager'), nudge.id, nudge.fingerprint);
    expect(approved.kind).toBe('executed');
    expect((await getProposal(db, w.actorFor('owner'), nudge.id)).status).toBe('approved');
  });

  it('takes the waiting nudge back once its day is no longer quiet', async () => {
    const w = await world();
    await quietWeek(w, new ScriptedProvider([draftAnswer()]));
    const [nudge] = await nudges(w);
    if (nudge === undefined) throw new Error('no nudge');
    await fillWednesday(w);
    const result = await quietWeek(w, new ScriptedProvider([]));
    expect(result.withdrawn).toBe(1);
    expect((await getProposal(db, w.actorFor('owner'), nudge.id)).status).toBe('superseded');
  });

  it('asks nobody who opted out, while suggestions are paused, or without a mailing address', async () => {
    const optedOut = await world();
    await withTenant(db, optedOut.tenantId, (tx) =>
      optOutClientEmail(
        tx,
        ClientIdSchema.parse(optedOut.placeholders.get('{{client:sara}}')),
        optedOut.clock.now(),
      ),
    );
    expect((await quietWeek(optedOut, new ScriptedProvider([]))).drafted).toBe(0);

    const paused = await world();
    await changeFeedSettings(db, paused.actorFor('owner'), { suggestionsPaused: true });
    expect((await quietWeek(paused, new ScriptedProvider([]))).drafted).toBe(0);

    const noAddress = await world({ feed: { optedOut: [], mailingAddress: false } });
    expect((await quietWeek(noAddress, new ScriptedProvider([]))).drafted).toBe(0);

    // And without a model, nothing at all.
    const noModel = await world();
    expect(await quietWeek(noModel, null)).toMatchObject({ drafted: 0, quietDays: 0 });
  });

  it('keeps to its own business', async () => {
    const first = await world();
    const second = await world();
    await quietWeek(first, new ScriptedProvider([draftAnswer()]));
    expect(await nudges(second)).toEqual([]);
    expect((await quietWeek(second, new ScriptedProvider([draftAnswer()]))).drafted).toBe(1);
    expect(await nudges(first)).toHaveLength(1);
  });
});
