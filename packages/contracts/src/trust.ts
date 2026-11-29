import { z } from 'zod';
import type { Permission } from './permissions.js';
import { UserIdSchema } from './tenancy.js';
import { UtcDateTimeSchema } from './time.js';

/**
 * Risk tier every AI tool declares (docs/architecture/ai-agent-and-trust-layer.md).
 * The tier bounds which autonomy levels a tenant may choose for the action.
 */
export const RiskTierSchema = z.enum(['read', 'internal_write', 'external_or_irreversible']);
export type RiskTier = z.infer<typeof RiskTierSchema>;

/**
 * Autonomy dial per action type: "ask me" / "do it and tell me" / "just do it".
 */
export const AutonomyLevelSchema = z.enum(['ask', 'notify', 'auto']);
export type AutonomyLevel = z.infer<typeof AutonomyLevelSchema>;

/**
 * The actions on the autonomy dial (the Autonomy settings page, docs/mockups): what the AI may
 * do with or without asking. Reading ("check availability, look up clients") is always allowed
 * and is not on the dial. Each tool (Phase 6) names one of these as its `actionType`.
 */
export const AutonomyActionSchema = z.enum([
  'booking.create',
  'booking.move',
  'booking.cancel',
  'booking.no_show',
  'booking.release',
  'booking_request.accept',
  'time.block',
  'client_note.save',
  'rule.change',
  'task.create',
  'waitlist.change',
  'message.confirmation',
  'message.rebooking_nudge',
  'message.waitlist_offer',
  'message.bulk',
  'message.review_request',
  'message.client',
  'message.client_answer',
  'payment.no_show_fee',
]);
export type AutonomyAction = z.infer<typeof AutonomyActionSchema>;

/**
 * How long an action the AI took can be undone (ADR-0028), fixed when it runs:
 * - `for`: this many minutes, and with `notAfterAppointmentStart` never once the appointment it
 *   touched has started (a booking can't be un-made after the client sat down);
 * - `until_sent`: a message can be taken back while it has not left (AI-queued client emails
 *   wait `AI_EMAIL_GRACE_SECONDS` first, so Undo really unsends them).
 */
export type UndoWindow =
  { kind: 'for'; minutes: number; notAfterAppointmentStart: boolean } | { kind: 'until_sent' };

const DAY = 24 * 60;
const BOOKING_UNDO: UndoWindow = { kind: 'for', minutes: DAY, notAfterAppointmentStart: true };
const UNTIL_SENT: UndoWindow = { kind: 'until_sent' };

/**
 * Each action's risk tier, the platform default (approved with the mockups, S2; `booking.cancel`
 * and `task.create` by PCR-003), whether "just do it" may be chosen at all (never for one
 * message to many clients), the permission a member needs to approve or undo it, and its undo
 * window.
 */
export const AUTONOMY_ACTIONS = {
  'booking.create': {
    riskTier: 'internal_write',
    defaultLevel: 'ask',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: BOOKING_UNDO,
  },
  // A move emails the client the new time, so it waits for the member's OK by default (S53,
  // ADR-0055: client-visible moves ask; it was "do it and tell me" before).
  'booking.move': {
    riskTier: 'internal_write',
    defaultLevel: 'ask',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: BOOKING_UNDO,
  },
  // Undo restores the booking only while its time is still free and has not started.
  'booking.cancel': {
    riskTier: 'internal_write',
    defaultLevel: 'ask',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: BOOKING_UNDO,
  },
  // A visit that started marked a no-show (S56a, ADR-0060): nothing reaches the client, so it
  // is done and told by default; Undo puts it back to booked for a day, after the start too.
  'booking.no_show': {
    riskTier: 'internal_write',
    defaultLevel: 'notify',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: { kind: 'for', minutes: DAY, notAfterAppointmentStart: false },
  },
  // An unconfirmed visit released at the confirm cut-off (S78.2, ADR-0071 §S78.2): the client is
  // told and a deposit refunded, so a person always says yes (ask in every preset), and nothing
  // takes it back (the card says so; Undo has no inverse to run).
  'booking.release': {
    riskTier: 'external_or_irreversible',
    defaultLevel: 'ask',
    allowsAuto: false,
    askOnly: true,
    permission: 'bookings.manage',
    undo: UNTIL_SENT,
  },
  'booking_request.accept': {
    riskTier: 'internal_write',
    defaultLevel: 'notify',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: BOOKING_UNDO,
  },
  'time.block': {
    riskTier: 'internal_write',
    defaultLevel: 'notify',
    allowsAuto: true,
    permission: 'time_off.manage',
    undo: { kind: 'for', minutes: DAY, notAfterAppointmentStart: false },
  },
  'client_note.save': {
    riskTier: 'internal_write',
    defaultLevel: 'notify',
    allowsAuto: true,
    permission: 'client_notes.manage',
    undo: { kind: 'for', minutes: 7 * DAY, notAfterAppointmentStart: false },
    // What is remembered shapes later answers: after untrusted text it waits for a person
    // (playbook principle 5, S30 D-2), whatever the dial says.
    asksAfterUntrusted: true,
  },
  // A learned rule (S31, playbook D-10): a booking rule or working hours from a preference the
  // member stated. It changes who can book, so a person always confirms it: the dial is locked
  // to "ask", and only members who manage rules approve it.
  'rule.change': {
    riskTier: 'internal_write',
    defaultLevel: 'ask',
    allowsAuto: false,
    askOnly: true,
    permission: 'rules.manage',
    undo: { kind: 'for', minutes: 7 * DAY, notAfterAppointmentStart: false },
  },
  'task.create': {
    riskTier: 'internal_write',
    defaultLevel: 'notify',
    allowsAuto: true,
    permission: 'tasks.manage',
    undo: { kind: 'for', minutes: 7 * DAY, notAfterAppointmentStart: false },
  },
  // Adding a client to the waitlist (S37, playbook D-11): Undo takes the entry off the list.
  'waitlist.change': {
    riskTier: 'internal_write',
    defaultLevel: 'notify',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: { kind: 'for', minutes: 7 * DAY, notAfterAppointmentStart: false },
  },
  'message.confirmation': {
    riskTier: 'external_or_irreversible',
    defaultLevel: 'auto',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: UNTIL_SENT,
  },
  'message.rebooking_nudge': {
    riskTier: 'external_or_irreversible',
    defaultLevel: 'ask',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: UNTIL_SENT,
  },
  'message.waitlist_offer': {
    riskTier: 'external_or_irreversible',
    defaultLevel: 'ask',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: UNTIL_SENT,
  },
  // A thank-you after a visit asking for a review (S55.2, ADR-0059): asks by default, like
  // every marketing email; at most one a client per 90 days.
  'message.review_request': {
    riskTier: 'external_or_irreversible',
    defaultLevel: 'ask',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: UNTIL_SENT,
  },
  // One email the member asked for, to one client about one visit (S56a, ADR-0060): a reminder,
  // "running late" or their own note. It reaches a client, so it asks by default.
  'message.client': {
    riskTier: 'external_or_irreversible',
    defaultLevel: 'ask',
    allowsAuto: true,
    permission: 'bookings.manage',
    undo: UNTIL_SENT,
  },
  // An answer to a client's question from the shop's facts (S82a, ADR-0074): it reaches a
  // client in words the AI wrote, so a person sends it ("ask" only until S82b's recording
  // shows the model never invents one, pass^3).
  'message.client_answer': {
    riskTier: 'external_or_irreversible',
    defaultLevel: 'ask',
    allowsAuto: false,
    askOnly: true,
    permission: 'clients.manage',
    undo: UNTIL_SENT,
  },
  'message.bulk': {
    riskTier: 'external_or_irreversible',
    defaultLevel: 'ask',
    allowsAuto: false,
    permission: 'clients.manage',
    undo: UNTIL_SENT,
  },
  // A no-show fee charged to the card the client kept (S68, ADR-0068 amendment): money moves, so
  // a person always says yes (the dial is locked to "ask"), and only owners may (`payments.manage`,
  // as for the business's Stripe account). Undo for a day: it cancels the charge while it waits
  // and refunds it once taken.
  'payment.no_show_fee': {
    riskTier: 'external_or_irreversible',
    defaultLevel: 'ask',
    allowsAuto: false,
    askOnly: true,
    permission: 'payments.manage',
    undo: { kind: 'for', minutes: DAY, notAfterAppointmentStart: false },
  },
} as const satisfies Record<
  AutonomyAction,
  {
    riskTier: RiskTier;
    defaultLevel: AutonomyLevel;
    allowsAuto: boolean;
    permission: Permission;
    undo: UndoWindow;
    /** After untrusted text in the turn it always asks (memory saves, S30). */
    asksAfterUntrusted?: true;
    /** Only "ask" may be chosen: it always waits for a person (learned rules, S31). */
    askOnly?: true;
  }
>;

/** Whether a business may choose `level` for `action` on the dial. */
export function levelAllowed(action: AutonomyAction, level: AutonomyLevel): boolean {
  const meta: { allowsAuto: boolean; askOnly?: true } = AUTONOMY_ACTIONS[action];
  if (meta.askOnly === true) return level === 'ask';
  return level !== 'auto' || meta.allowsAuto;
}

/** More recipients than this make a message bulk: it always asks first (AC-W7-3). */
export const BULK_RECIPIENT_LIMIT = 10;

/** AI-queued client emails wait this long before they go, so Undo can unsend them (ADR-0028). */
export const AI_EMAIL_GRACE_SECONDS = 120;

/**
 * Autonomy levels for some actions (an industry template's defaults, later a business's own
 * choices); the others keep their platform default. "Just do it" is refused where it is not
 * allowed.
 */
export const AutonomySettingsSchema = z
  .partialRecord(AutonomyActionSchema, AutonomyLevelSchema)
  .refine(
    (settings) =>
      Object.entries(settings).every(([action, level]) =>
        levelAllowed(action as AutonomyAction, level),
      ),
    { message: 'This level is not allowed for this action' },
  );
export type AutonomySettings = z.infer<typeof AutonomySettingsSchema>;

/**
 * A business's autonomy, as the Autonomy settings page shows it: the level of every action
 * (its own choice, else its template's, else the platform default) and the "Ask me first for
 * everything" switch, which makes every write wait for approval while it is on.
 */
export const BusinessAutonomySchema = z
  .object({
    askFirst: z.boolean(),
    levels: z.record(AutonomyActionSchema, AutonomyLevelSchema),
  })
  .strict();
export type BusinessAutonomy = z.infer<typeof BusinessAutonomySchema>;

/**
 * The Autonomy page's presets (S53, ADR-0055): one tap sets every action. `careful` asks before
 * every change; `balanced` is the business's defaults (its template's, else the platform's);
 * `hands_off` does every change inside Pepper alone, sends confirmations alone, sends nudges and
 * waitlist offers and tells the member, and still asks for a message to many clients and a new
 * booking rule. A business whose levels match none is "your own mix" (`null`).
 */
export const AutonomyPresetSchema = z.enum(['careful', 'balanced', 'hands_off']);
export type AutonomyPreset = z.infer<typeof AutonomyPresetSchema>;

/** The levels a preset sets, every one allowed for its action; `defaults` for `balanced`. */
export function presetLevels(
  preset: AutonomyPreset,
  defaults: Record<AutonomyAction, AutonomyLevel>,
): Record<AutonomyAction, AutonomyLevel> {
  const levels = {} as Record<AutonomyAction, AutonomyLevel>;
  for (const action of AutonomyActionSchema.options) {
    levels[action] = presetLevel(preset, action, defaults[action]);
  }
  return levels;
}

function presetLevel(
  preset: AutonomyPreset,
  action: AutonomyAction,
  balanced: AutonomyLevel,
): AutonomyLevel {
  if (preset === 'careful') return 'ask';
  if (preset === 'balanced') return balanced;
  if (action === 'message.bulk') return 'ask';
  const meta = AUTONOMY_ACTIONS[action];
  const wanted: AutonomyLevel =
    meta.riskTier === 'external_or_irreversible' && action !== 'message.confirmation'
      ? 'notify'
      : 'auto';
  if (levelAllowed(action, wanted)) return wanted;
  return levelAllowed(action, 'notify') ? 'notify' : 'ask';
}

/** The preset the levels match, or `null` ("your own mix"); `careful` wins a tie. */
export function presetOf(
  levels: Record<AutonomyAction, AutonomyLevel>,
  defaults: Record<AutonomyAction, AutonomyLevel>,
): AutonomyPreset | null {
  return (
    AutonomyPresetSchema.options.find((preset) => {
      const wanted = presetLevels(preset, defaults);
      return AutonomyActionSchema.options.every((action) => levels[action] === wanted[action]);
    }) ?? null
  );
}

/** `GET /v1/autonomy`: the business's autonomy and the preset it matches (S53). */
export const AutonomyViewSchema = BusinessAutonomySchema.extend({
  preset: AutonomyPresetSchema.nullable(),
}).strict();
export type AutonomyView = z.infer<typeof AutonomyViewSchema>;

/**
 * A change to a business's autonomy: the switch, and levels per action (`null`: back to the
 * template's or platform default), or a preset (S53) instead of levels. "Just do it" is refused
 * where it is not allowed.
 */
export const AutonomyChangeSchema = z
  .object({
    askFirst: z.boolean().optional(),
    preset: AutonomyPresetSchema.optional(),
    levels: z
      .partialRecord(AutonomyActionSchema, AutonomyLevelSchema.nullable())
      .refine(
        (levels) =>
          Object.entries(levels).every(
            ([action, level]) => level === null || levelAllowed(action as AutonomyAction, level),
          ),
        { message: 'This level is not allowed for this action' },
      )
      .optional(),
  })
  .strict()
  .refine((change) => change.preset === undefined || change.levels === undefined, {
    message: 'Choose a preset or levels, not both',
  });
export type AutonomyChange = z.infer<typeof AutonomyChangeSchema>;

/** Correct actions of one kind in a row after which Pepper offers to do that kind alone (S53). */
export const EARNED_TRUST_STREAK = 20;

/**
 * One action's track record (S53, ADR-0055), from the AI's executions and proposals the member
 * may see: how often Pepper did it in the last 30 days (the Activity log's count), how many it
 * did in a row since its last mistake (an Undo marked "wrong", or a card turned down; the last
 * 90 days), and the level Pepper offers to move it to once that reaches
 * `EARNED_TRUST_STREAK` (`null`: no offer; only for members who change autonomy).
 */
export const ActionTrackRecordSchema = z.strictObject({
  action: AutonomyActionSchema,
  doneLast30Days: z.number().int().min(0),
  correctInARow: z.number().int().min(0),
  offer: AutonomyLevelSchema.nullable(),
});
export type ActionTrackRecord = z.infer<typeof ActionTrackRecordSchema>;

/** `GET /v1/autonomy/track-record`: every action on the dial, in the dial's order. */
export const AutonomyTrackRecordSchema = z.strictObject({
  actions: z.array(ActionTrackRecordSchema).length(AutonomyActionSchema.options.length),
});
export type AutonomyTrackRecord = z.infer<typeof AutonomyTrackRecordSchema>;

// ---------------------------------------------------------------------------------------------
// Decisions (ADR-0028). `decideAutonomy` in @pepper/core turns an action, the business's
// settings and what the domain knows about the turn into one of these. Nothing in its input
// comes from the model's arguments.

/**
 * What happens to a write the AI wants to make: run it quietly (a receipt in the activity),
 * run it and tell the member (a "done for you" card with Undo), or propose it and wait.
 */
export const AutonomyOutcomeSchema = z.enum(['execute', 'execute_and_notify', 'propose']);
export type AutonomyOutcome = z.infer<typeof AutonomyOutcomeSchema>;

/**
 * Why, as a stable code the *Why?* sheet can explain: reading needs no permission; the
 * business's setting; "Ask me first for everything" is on; a message to more than
 * `BULK_RECIPIENT_LIMIT` clients; the turn read untrusted text (a client's note, a booking
 * message) before an external action, or before a quiet write; changing autonomy itself.
 */
export const AutonomyReasonSchema = z.enum([
  'read_only',
  'setting',
  'ask_first',
  'bulk_lock',
  'untrusted_context',
  'autonomy_change',
]);
export type AutonomyReason = z.infer<typeof AutonomyReasonSchema>;

/**
 * What the domain knows about one tool call, for `decideAutonomy`: the dial actions it involves
 * (a move that emails the client is `booking.move` and `message.confirmation`; none for a
 * read), the tier the tool declares (the actions' own tiers apply if stricter), the clients a
 * message would reach as its preview counted them, whether the turn read untrusted text (a
 * client's note, a booking-page message), and whether it changes the autonomy settings.
 */
export const AutonomyRequestSchema = z
  .object({
    actions: z.array(AutonomyActionSchema).max(AutonomyActionSchema.options.length),
    tier: RiskTierSchema,
    recipients: z.number().int().min(0),
    untrustedContext: z.boolean(),
    /**
     * Whether that untrusted text came from outside the team (a client's message, an import),
     * not only from what the business remembers (S30): saving to memory then always asks. When
     * not given, any untrusted text counts.
     */
    outsideText: z.boolean().optional(),
    changesAutonomy: z.boolean().optional(),
  })
  .strict();
export type AutonomyRequest = z.input<typeof AutonomyRequestSchema>;

export const AutonomyDecisionSchema = z
  .object({ outcome: AutonomyOutcomeSchema, reason: AutonomyReasonSchema })
  .strict();
export type AutonomyDecision = z.infer<typeof AutonomyDecisionSchema>;

// ---------------------------------------------------------------------------------------------
// Action records (ADR-0028): proposals waiting for a member, and executions with their undo.

export const ActionProposalIdSchema = z.uuid().toLowerCase().brand<'ActionProposalId'>();
export type ActionProposalId = z.infer<typeof ActionProposalIdSchema>;

export const ActionExecutionIdSchema = z.uuid().toLowerCase().brand<'ActionExecutionId'>();
export type ActionExecutionId = z.infer<typeof ActionExecutionIdSchema>;

/**
 * A proposal waits (`pending`) until a member approves or rejects it, it expires, or a newer
 * proposal for the same thing (or a fresh preview after the world changed) supersedes it.
 */
export const ProposalStatusSchema = z.enum([
  'pending',
  'approved',
  'rejected',
  'expired',
  'superseded',
]);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

/** An execution is `done` until it is undone. */
export const ExecutionStatusSchema = z.enum(['done', 'undone']);
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>;

/** Why a member undid an action: feeds the wrong-action rate (vision metric, < 1%). */
export const UndoReasonSchema = z.enum(['wrong', 'changed_mind', 'other']);
export type UndoReason = z.infer<typeof UndoReasonSchema>;

/** A tool's name (`verb_noun`, S24) or another stable code. */
export const TrustCodeSchema = z.string().regex(/^[a-z][a-z0-9_.:-]{0,63}$/, 'A lowercase code');

/**
 * The fingerprint of what a member was shown (SHA-256, lowercase hex): the payload, the state
 * the preview read and the would-be messages. Approval recomputes it; a mismatch is stale.
 */
export const StateFingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/, 'A SHA-256 hex digest');
export type StateFingerprint = z.infer<typeof StateFingerprintSchema>;

/** Names one AI action across retries: `(conversation, turn, tool call)` from S25. */
export const ActionIdempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9.:_-]{8,200}$/, 'Use letters, digits and .:_- only');

/** Names what a proposal changes (e.g. `booking:<id>`); one pending proposal per target. */
export const ActionTargetKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9.:_-]{1,200}$/, 'Use letters, digits and .:_- only');

/** Largest stored payload, preview, before/after, inverse or explanation, as JSON. */
export const TRUST_JSON_MAX_BYTES = 8192;
const TRUST_JSON_MAX_DEPTH = 8;

// Bounded parts (RFC 5321 lengths) keep matching linear on long texts.
const EMAIL_LIKE = /[^\s@<>()]{1,64}@[^\s@<>()]{1,253}\.[^\s@<>()]{2,63}/;
// Ids, dates and times are digits and dashes too: they are taken out before looking for a
// phone number (7 or more digits with only spaces, dots, dashes, brackets or a plus between).
const NOT_A_PHONE = [
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
  /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?/g,
  /\d{1,2}:\d{2}(?::\d{2})?/g,
];
const PHONE_LIKE = /\+?\d(?:[\s().-]{0,3}\d){6,}/;

/** Whether `text` looks like it holds an email address or a phone number. */
export function looksLikeContact(text: string): boolean {
  if (EMAIL_LIKE.test(text)) return true;
  const rest = NOT_A_PHONE.reduce((value, pattern) => value.replace(pattern, ' '), text);
  return PHONE_LIKE.test(rest);
}

const EMAILS = new RegExp(EMAIL_LIKE.source, 'g');
const PROTECTED_OR_PHONE = new RegExp(
  `(${NOT_A_PHONE.map((pattern) => pattern.source).join('|')})|${PHONE_LIKE.source}`,
  'gi',
);

/**
 * `text` with email addresses and phone numbers replaced by a note (D-5: a member's message
 * goes to the AI provider without contacts; the tools never need them). Ids, dates and times
 * stay. The result never `looksLikeContact`: a text whose digits only form a number across
 * a date or time loses its digits instead.
 */
export function redactContacts(text: string): string {
  // The notes are in brackets an address can't contain, so a note never joins what is left
  // around it into a new address.
  const redacted = text
    .replace(EMAILS, '(email removed)')
    .replace(PROTECTED_OR_PHONE, (match, kept: string | undefined) =>
      kept === undefined ? '(phone removed)' : match,
    );
  return looksLikeContact(redacted) ? redacted.replace(/\d/g, '#') : redacted;
}

const encoder = new TextEncoder();

function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length;
}

/** The JSON size of `value`, or `null` if it can't be written as JSON (checked separately). */
function safeJsonBytes(value: unknown): number | null {
  try {
    const text = JSON.stringify(value) as string | undefined;
    return text === undefined ? null : encoder.encode(text).length;
  } catch {
    return null;
  }
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function checkJson(value: unknown, depth: number, issues: string[]): void {
  if (depth > TRUST_JSON_MAX_DEPTH) {
    issues.push('nested too deeply');
    return;
  }
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) issues.push('a number that is not finite');
    return;
  }
  if (typeof value === 'string') {
    if (looksLikeContact(value)) issues.push('an email address or phone number');
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) checkJson(item, depth + 1, issues);
    return;
  }
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const [key, item] of Object.entries(value)) {
      if (looksLikeContact(key)) issues.push('an email address or phone number');
      checkJson(item, depth + 1, issues);
    }
    return;
  }
  issues.push('a value that is not JSON');
}

/**
 * JSON stored with an AI action (payload, preview, before/after, inverse, explanation parts):
 * ids, times, codes and the member's own short texts, at most `TRUST_JSON_MAX_BYTES`, and never
 * a client's email address or phone number (PII stays in the client's record; a defence in
 * depth behind each tool's own strict schema).
 */
export const TrustJsonSchema = z.custom<Json>().superRefine((value, ctx) => {
  // Size first, so a huge value is refused before any text in it is scanned.
  const bytes = safeJsonBytes(value);
  if (bytes !== null && bytes > TRUST_JSON_MAX_BYTES) {
    ctx.addIssue({ code: 'custom', message: `Larger than ${String(TRUST_JSON_MAX_BYTES)} bytes` });
    return;
  }
  const issues: string[] = [];
  checkJson(value, 0, issues);
  for (const issue of new Set(issues)) {
    ctx.addIssue({ code: 'custom', message: `Holds ${issue}` });
  }
});
export type TrustJson = Json;

/**
 * Explanation facts that name a remembered fact (S30, playbook principle 7): by its id only,
 * read live when *Why?* or a card shows it, so forgetting the fact forgets it here too.
 * - `memory_fact`: the fact a memory tool saved, changed or forgets;
 * - `memory_warning`: a fact the booking warns about (an allergy on a color service);
 * - `memory_last_visit`: a note of the client's last visit;
 * - `memory_recalled`: a fact that came with a record the turn read.
 */
export const MEMORY_FACT_KINDS = [
  'memory_fact',
  'memory_warning',
  'memory_last_visit',
  'memory_recalled',
] as const;
export type MemoryFactKind = (typeof MEMORY_FACT_KINDS)[number];

/**
 * *Why?* (playbook principle 9), assembled from facts, never from model prose: the member's
 * message it answered (by id, S25), the tools called with their inputs, the rules and facts
 * used, the alternatives offered, whether untrusted text was in the turn, and the autonomy
 * decision.
 */
export const ActionExplanationSchema = z
  .object({
    requestMessageId: z.uuid().nullable(),
    steps: z.array(z.object({ tool: TrustCodeSchema, input: TrustJsonSchema }).strict()).max(10),
    facts: z
      .array(
        z
          .object({ kind: TrustCodeSchema, ref: z.uuid().nullable(), value: TrustJsonSchema })
          .strict()
          .refine(
            (fact) =>
              !(MEMORY_FACT_KINDS as readonly string[]).includes(fact.kind) ||
              (fact.ref !== null && fact.value === null),
            'A remembered fact is named by its id, never by its value',
          ),
      )
      .max(20),
    alternatives: z.array(TrustJsonSchema).max(5),
    untrustedContext: z.boolean(),
    decision: AutonomyDecisionSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (jsonBytes(value) > TRUST_JSON_MAX_BYTES) {
      ctx.addIssue({
        code: 'custom',
        message: `Larger than ${String(TRUST_JSON_MAX_BYTES)} bytes`,
      });
    }
  });
export type ActionExplanation = z.infer<typeof ActionExplanationSchema>;

/** A proposal as the services return it (the chat card and, later, the feed). */
export const ActionProposalSchema = z
  .object({
    id: ActionProposalIdSchema,
    action: AutonomyActionSchema,
    tool: TrustCodeSchema,
    /** The tool's version when proposed: an older version's proposal expires (S26). */
    toolVersion: z.int().min(1),
    targetKey: ActionTargetKeySchema,
    status: ProposalStatusSchema,
    payload: TrustJsonSchema,
    preview: TrustJsonSchema,
    fingerprint: StateFingerprintSchema,
    explanation: ActionExplanationSchema,
    requestedByUserId: UserIdSchema.nullable(),
    recordOwnerUserId: UserIdSchema.nullable(),
    decidedByUserId: UserIdSchema.nullable(),
    decidedAt: UtcDateTimeSchema.nullable(),
    expiresAt: UtcDateTimeSchema,
    createdAt: UtcDateTimeSchema,
  })
  .strict();
export type ActionProposal = z.infer<typeof ActionProposalSchema>;

/** An executed action, its receipt and its undo. */
export const ActionExecutionSchema = z
  .object({
    id: ActionExecutionIdSchema,
    proposalId: ActionProposalIdSchema.nullable(),
    action: AutonomyActionSchema,
    tool: TrustCodeSchema,
    outcome: AutonomyOutcomeSchema,
    status: ExecutionStatusSchema,
    entity: z.object({ type: TrustCodeSchema, id: z.uuid() }).strict(),
    before: TrustJsonSchema,
    after: TrustJsonSchema,
    explanation: ActionExplanationSchema,
    outboxMessageIds: z.array(z.uuid()).max(100),
    onBehalfOfUserId: UserIdSchema.nullable(),
    /** Whose request it answered: a lead may have approved a staff member's proposal (S26). */
    requestedByUserId: UserIdSchema.nullable(),
    recordOwnerUserId: UserIdSchema.nullable(),
    /** The tool's one sentence about it; `null` for receipts from before S26. */
    summary: z.string().max(600).nullable(),
    undoUntil: UtcDateTimeSchema.nullable(),
    undoneByUserId: UserIdSchema.nullable(),
    undoneAt: UtcDateTimeSchema.nullable(),
    undoReason: UndoReasonSchema.nullable(),
    createdAt: UtcDateTimeSchema,
  })
  .strict();
export type ActionExecution = z.infer<typeof ActionExecutionSchema>;
