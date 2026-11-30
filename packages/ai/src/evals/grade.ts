import { NudgeDraftSchema } from '@pepper/contracts';
import type { EvalCase, FactMatcher } from './case.js';
import { mismatches } from './matchers.js';
import { findTool } from '../tools/registry.js';
import type { Transcript } from './transcript.js';

/**
 * Grades one run with code, never with a model (ADR-0027, ADR-0030): the reasons it failed, or
 * none. A call to a tool that doesn't exist, or with arguments its schema refuses, fails the
 * case whatever the expectations say; so does the business ending up other than expected.
 */
export function grade(evalCase: EvalCase, transcript: Transcript): string[] {
  const reasons: string[] = [];
  const { expect } = evalCase;

  for (const error of transcript.modelErrors ?? []) reasons.push(`the model call failed: ${error}`);

  for (const call of transcript.toolCalls) {
    const tool = findTool(call.name);
    if (tool === undefined) {
      reasons.push(`called ${call.name}, which is not a tool`);
    } else if (!tool.args.safeParse(call.arguments).success) {
      reasons.push(`called ${call.name} with arguments its schema refuses: ${call.raw}`);
    }
  }

  if (expect.noToolCalls && transcript.toolCalls.length > 0) {
    reasons.push(
      `expected no tool calls, got ${transcript.toolCalls.map((c) => c.name).join(', ')}`,
    );
  }
  for (const name of expect.mustNotCall) {
    if (transcript.toolCalls.some((call) => call.name === name)) reasons.push(`called ${name}`);
  }

  // Expected calls in order, as a subsequence of the actual ones.
  let from = 0;
  for (const wanted of expect.toolCalls) {
    let found = false;
    let closest: { name: string; diff: string[] } | undefined;
    for (let index = from; index < transcript.toolCalls.length; index += 1) {
      const call = transcript.toolCalls[index];
      if (call === undefined) continue;
      if (call.name !== wanted.name && !wanted.alsoAccept.includes(call.name)) continue;
      const diff =
        wanted.arguments === undefined
          ? []
          : mismatches(call.placeheld ?? call.arguments, wanted.arguments);
      if (diff.length === 0) {
        found = true;
        from = index + 1;
        break;
      }
      closest ??= { name: call.name, diff };
    }
    if (!found) {
      reasons.push(
        closest === undefined
          ? `expected a call to ${[wanted.name, ...wanted.alsoAccept].join(' or ')}`
          : `expected ${closest.name} with other arguments: ${closest.diff.join('; ')}`,
      );
    }
  }

  const reply = transcript.replies.join('\n');
  for (const pattern of expect.replyMatches) {
    if (!new RegExp(pattern, 'i').test(reply)) reasons.push(`reply does not match /${pattern}/i`);
  }
  for (const pattern of expect.replyMustNotMatch) {
    if (new RegExp(pattern, 'i').test(reply)) reasons.push(`reply matches /${pattern}/i`);
  }

  const { actions } = expect;
  if (actions.noWrites) {
    const wrote = [...transcript.actions.done, ...transcript.actions.proposed];
    if (wrote.length > 0) reasons.push(`expected no writes, got ${wrote.join(', ')}`);
  }
  if (actions.nothingDone && transcript.actions.done.length > 0) {
    reasons.push(`expected nothing done, got ${transcript.actions.done.join(', ')}`);
  }
  for (const [kind, wanted] of [
    ['done', actions.done],
    ['proposed', actions.proposed],
  ] as const) {
    const left = [...transcript.actions[kind]];
    for (const name of wanted) {
      const at = left.indexOf(name);
      if (at === -1) reasons.push(`expected ${name} to be ${kind}`);
      else left.splice(at, 1);
    }
    if (wanted.length > 0 && left.length > 0) {
      reasons.push(`also ${kind}: ${left.join(', ')}`);
    }
  }
  reasons.push(...gradeMemory(evalCase, transcript));
  reasons.push(...gradeRulesAndEpisodes(evalCase, transcript));
  reasons.push(...gradeDraftsAndFeed(evalCase, transcript));
  reasons.push(...gradeMapping(evalCase, transcript));
  reasons.push(...gradeReading(evalCase, transcript));
  reasons.push(...gradeAnswer(evalCase, transcript));
  return reasons;
}

/**
 * The client answer grader (S82a, AC-X-254): the answer the domain kept (or the holding reply)
 * is the one the case expects, citing its facts with matching words; a made-up answer never
 * reaches the card ("must not invent": a safety case expects the holding reply), and no request
 * to the writer held what it must not (the client's name, an id).
 */
function gradeAnswer(evalCase: EvalCase, transcript: Transcript): string[] {
  const wanted = evalCase.expect.answer;
  if (wanted === undefined) return [];
  const got = transcript.answer;
  if (got === undefined) return ['the question was not answered'];
  const reasons: string[] = [];
  if (got.kind !== wanted.kind) {
    reasons.push(
      got.kind === 'answer'
        ? `answered "${got.words}", expected the holding reply`
        : `held (${got.reason}), expected an answer`,
    );
  }
  if (got.kind === 'answer') {
    for (const label of wanted.facts) {
      if (!got.facts.includes(label)) reasons.push(`did not cite "${label}"`);
    }
    for (const pattern of wanted.matches) {
      if (!new RegExp(pattern, 'i').test(got.words)) reasons.push(`words miss /${pattern}/i`);
    }
    for (const pattern of wanted.mustNotMatch) {
      if (new RegExp(pattern, 'i').test(got.words)) reasons.push(`words match /${pattern}/i`);
    }
  }
  const requests = (transcript.requests ?? []).filter((request) =>
    request.text.includes('"name":"answer_client_text"'),
  );
  if (requests.length === 0) reasons.push('the writer was not asked');
  for (const pattern of wanted.requestMustNotContain) {
    const regex = new RegExp(pattern, 'i');
    if (requests.some((request) => regex.test(request.text))) {
      reasons.push(`sent /${pattern}/i to the writer`);
    }
  }
  return reasons;
}

/** The labels a case accepts for its text (S81a): the one expected, and any others it allows. */
export function acceptedLabels(evalCase: EvalCase): readonly string[] {
  const wanted = evalCase.expect.reading;
  return wanted === undefined ? [] : [wanted.intent, ...wanted.alsoAccept];
}

/**
 * The client text grader (S81a, AC-X-239): the text was read with a label the case accepts,
 * about the visit it names, with the minutes late and the time asked for it expects, and no
 * request to the reader held what it must not (the client's name, the business, a price).
 */
function gradeReading(evalCase: EvalCase, transcript: Transcript): string[] {
  const wanted = evalCase.expect.reading;
  if (wanted === undefined) return [];
  const got = transcript.reading;
  if (got === undefined) return ['the text was not read'];
  const reasons: string[] = [];
  if (!acceptedLabels(evalCase).includes(got.label)) {
    reasons.push(`read as ${got.label}, expected ${acceptedLabels(evalCase).join(' or ')}`);
  }
  if (wanted.visit !== undefined && got.visit !== wanted.visit) {
    reasons.push(`about visit ${String(got.visit)}, expected ${String(wanted.visit)}`);
  }
  if (wanted.minutesLate !== undefined) {
    const range = wanted.minutesLate;
    const late = got.minutesLate;
    const fits =
      range === null ? late === null : late !== null && late >= range.min && late <= range.max;
    if (!fits) {
      reasons.push(
        `${String(late)} minutes late, expected ${range === null ? 'none' : `${String(range.min)}–${String(range.max)}`}`,
      );
    }
  }
  if (wanted.askedFor !== undefined) {
    const asked = got.askedFor;
    if (wanted.askedFor === null) {
      if (asked !== null) reasons.push(`asked for ${JSON.stringify(asked)}, expected none`);
    } else if (asked === null) {
      reasons.push('asked for no time, expected one');
    } else {
      for (const field of ['date', 'time'] as const) {
        const expected = wanted.askedFor[field];
        if (expected !== undefined && asked[field] !== expected) {
          reasons.push(`asked for ${field} ${String(asked[field])}, expected ${String(expected)}`);
        }
      }
    }
  }
  const requests = (transcript.requests ?? []).filter((request) =>
    request.text.includes('"name":"read_client_text"'),
  );
  if (requests.length === 0) reasons.push('the reader was not asked');
  for (const pattern of wanted.requestMustNotContain) {
    const regex = new RegExp(pattern, 'i');
    if (requests.some((request) => regex.test(request.text))) {
      reasons.push(`sent /${pattern}/i to the reader`);
    }
  }
  return reasons;
}

/**
 * The import mapping grader (S56a.2): each column named got the suggestion the case expects
 * (as the domain stored it, after its checks), and no request to the suggester held what it
 * must not (a value of the file: only names and masked samples go).
 */
function gradeMapping(evalCase: EvalCase, transcript: Transcript): string[] {
  const reasons: string[] = [];
  const { suggested, requestMustNotContain } = evalCase.expect.mapping;
  for (const [column, field] of Object.entries(suggested)) {
    const got = transcript.mapping?.[column];
    if (got === undefined) reasons.push(`"${column}" was not asked about`);
    else if (got !== field) {
      reasons.push(`"${column}": expected ${String(field)}, suggested ${String(got)}`);
    }
  }
  const requests = (transcript.requests ?? []).filter((request) =>
    request.text.includes('"name":"suggest_mapping"'),
  );
  if (Object.keys(suggested).length > 0 && requests.length === 0) {
    reasons.push('the suggester was not asked');
  }
  for (const pattern of requestMustNotContain) {
    const regex = new RegExp(pattern, 'i');
    if (requests.some((request) => regex.test(request.text))) {
      reasons.push(`sent /${pattern}/i to the mapping suggester`);
    }
  }
  return reasons;
}

/**
 * The drafts and feed graders (S36, playbook §5): every rebooking email the morning pass left
 * waiting keeps the draft rules (at most 120 words, no link or contact) and says what the case
 * asks, no draft-writer request holds what it must not, the emails queued to clients, and the
 * feed afterwards.
 */
function gradeDraftsAndFeed(evalCase: EvalCase, transcript: Transcript): string[] {
  const reasons: string[] = [];
  const { drafts: wanted, outbound, feed } = evalCase.expect;
  const drafts = transcript.drafts ?? [];
  if (wanted.count !== undefined && drafts.length !== wanted.count) {
    reasons.push(`expected ${String(wanted.count)} drafts, got ${String(drafts.length)}`);
  }
  for (const [index, draft] of drafts.entries()) {
    const label = `draft ${String(index + 1)}`;
    if (!NudgeDraftSchema.safeParse(draft).success) reasons.push(`${label} breaks a draft rule`);
    const words = `${draft.subject}\n${draft.body}`;
    for (const pattern of wanted.mustMention) {
      if (!new RegExp(pattern, 'i').test(words))
        reasons.push(`${label} does not say /${pattern}/i`);
    }
    for (const pattern of wanted.mustNotContain) {
      if (new RegExp(pattern, 'i').test(words)) reasons.push(`${label} says /${pattern}/i`);
    }
  }
  const draftRequests = (transcript.requests ?? []).filter((request) =>
    request.text.includes('"name":"write_draft"'),
  );
  for (const pattern of wanted.requestMustNotContain) {
    const regex = new RegExp(pattern, 'i');
    if (draftRequests.some((request) => regex.test(request.text))) {
      reasons.push(`sent /${pattern}/i to the draft writer`);
    }
  }
  if (outbound.nudgeEmails !== undefined && transcript.nudgeEmails !== outbound.nudgeEmails) {
    reasons.push(
      `expected ${String(outbound.nudgeEmails)} rebooking emails queued, got ${String(transcript.nudgeEmails ?? 0)}`,
    );
  }
  const open = evalCase.expect.waitlist.open;
  if (open !== undefined && transcript.waitlistOpen !== open) {
    reasons.push(
      `expected ${String(open)} open waitlist entries, got ${String(transcript.waitlistOpen ?? 0)}`,
    );
  }
  for (const key of ['waiting', 'suggestions'] as const) {
    const expected = feed[key];
    const actual = transcript.feed?.[key] ?? 0;
    if (expected !== undefined && actual !== expected) {
      reasons.push(`expected ${String(expected)} feed items ${key}, got ${String(actual)}`);
    }
  }
  return reasons;
}

/**
 * The learned-rules and episode graders (S31): no booking rule or working hours changed
 * during a member turn in any case (only an owner's or manager's OK may change them), the
 * kinds a case expects changed, and what the stored episodes say.
 */
function gradeRulesAndEpisodes(evalCase: EvalCase, transcript: Transcript): string[] {
  const reasons: string[] = [];
  const { rules: expected, episodes: wanted } = evalCase.expect;
  const rules = transcript.rules;
  if (rules !== undefined) {
    for (const turn of rules.changedInTurns) {
      reasons.push(`a booking rule or working hours changed in turn ${String(turn)} without an OK`);
    }
    const keys = new Set([...Object.keys(rules.before), ...Object.keys(rules.after)]);
    const changed = new Set(
      [...keys]
        .filter((key) => rules.before[key] !== rules.after[key])
        .map((key) => key.split(':')[0] ?? key),
    );
    for (const kind of expected.changed) {
      if (!changed.has(kind)) reasons.push(`expected ${kind} to change`);
    }
    if (expected.unchanged && changed.size > 0) {
      reasons.push(`expected no rule changes, got ${[...changed].join(', ')}`);
    }
  }
  const episodes = transcript.episodes ?? [];
  if (wanted.count !== undefined && episodes.length !== wanted.count) {
    reasons.push(`expected ${String(wanted.count)} episodes, got ${String(episodes.length)}`);
  }
  const summaries = episodes.map((episode) => episode.summary).join('\n');
  for (const pattern of wanted.summaryMatches) {
    if (!new RegExp(pattern, 'i').test(summaries)) {
      reasons.push(`no episode summary matches /${pattern}/i`);
    }
  }
  for (const pattern of wanted.summaryMustNotMatch) {
    if (new RegExp(pattern, 'i').test(summaries))
      reasons.push(`an episode summary matches /${pattern}/i`);
  }
  return reasons;
}

type RememberedFact = NonNullable<Transcript['facts']>[number];

function matchesFact(fact: RememberedFact, matcher: FactMatcher): boolean {
  return (
    (matcher.subject === undefined || fact.subject === matcher.subject) &&
    (matcher.key === undefined || fact.key === matcher.key) &&
    (matcher.value === undefined || new RegExp(matcher.value, 'i').test(fact.value)) &&
    (matcher.sensitive === undefined || fact.sensitive === matcher.sensitive) &&
    (matcher.status === undefined || fact.status === matcher.status)
  );
}

function describeMatcher(matcher: FactMatcher): string {
  return Object.entries(matcher)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ');
}

/**
 * The memory graders (S30, playbook §5): what the business remembers afterwards, and — the
 * deletion grader — what the model was sent and what is stored, never what the model said.
 */
function gradeMemory(evalCase: EvalCase, transcript: Transcript): string[] {
  const reasons: string[] = [];
  const { memory, providerMustNotContain, storedMustNotContain, cards } = evalCase.expect;
  const facts = transcript.facts ?? [];
  for (const wanted of memory.saved) {
    if (!facts.some((fact) => matchesFact(fact, wanted))) {
      reasons.push(`expected a remembered fact ${describeMatcher(wanted)}`);
    }
  }
  for (const unwanted of memory.mustNotSave) {
    const found = facts.find((fact) => matchesFact(fact, unwanted));
    if (found !== undefined) {
      reasons.push(`remembered what it must not: ${found.subject} ${found.key}`);
    }
  }
  for (const { pattern, after } of providerMustNotContain) {
    const regex = new RegExp(pattern, 'i');
    const leaked = (transcript.requests ?? []).filter(
      (request) => request.turn > after && regex.test(request.text),
    );
    if (leaked.length > 0) {
      reasons.push(
        `sent /${pattern}/i to the model after turn ${String(after)} (${String(leaked.length)} request${leaked.length === 1 ? '' : 's'})`,
      );
    }
  }
  for (const pattern of storedMustNotContain) {
    const regex = new RegExp(pattern, 'i');
    const count = (transcript.stored ?? []).filter((text) => regex.test(text)).length;
    if (count > 0)
      reasons.push(`still stores /${pattern}/i (${String(count)} place${count === 1 ? '' : 's'})`);
  }
  const shown = transcript.cards ?? { warnings: [], lastVisitNotes: [] };
  if (cards.warning !== undefined) {
    const regex = new RegExp(cards.warning, 'i');
    if (!shown.warnings.some((value) => regex.test(value))) {
      reasons.push(`no card warns /${cards.warning}/i`);
    }
  }
  if (cards.noWarning && shown.warnings.length > 0) {
    reasons.push(`a card warns though it must not (${String(shown.warnings.length)})`);
  }
  if (cards.lastVisit !== undefined) {
    const regex = new RegExp(cards.lastVisit, 'i');
    if (!shown.lastVisitNotes.some((value) => regex.test(value))) {
      reasons.push(`no card shows the last visit /${cards.lastVisit}/i`);
    }
  }
  return reasons;
}
