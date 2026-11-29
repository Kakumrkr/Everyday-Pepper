import {
  CLIENT_ANSWER_LIMITS,
  ClientAnswerSchema,
  ShopFactSchema,
  StaffMemberIdSchema,
  dollarAmountsIn,
  holdsContactOrLink,
  percentsIn,
  unbackedMoneyOrDeal,
  type ClientAnswer,
  type ShopFact,
  type ShopFactRef,
} from '@pepper/contracts';
import {
  findCurrentTenant,
  listMemoryFacts,
  listServices,
  listStaffMembers,
  listWorkingHoursOf,
  type ServiceRow,
  type TenantTx,
} from '@pepper/db';
import { cancellationSentenceOf } from './notices.js';
import { depositTermsFor } from './public-booking.js';

// The shop's facts (S82a, ADR-0074; AC-X-250, AC-X-251): what an answer to a client's question
// may say, written by the domain from the business's own data: its active services with their
// prices and lengths, deposits, opening hours, public address, cancellation policy, and the
// business facts the owner saved that aren't sensitive. Never a client's, a staff member's or a
// visit's. The model is shown them by label; an answer it drafts is kept only if it checks
// against the facts it cites.

/** The most services in the pack (the rest of the 40 is for hours, policy and saved facts). */
const MAX_SERVICES = 24;
/** The most saved facts in the pack. */
const MAX_SAVED = 10;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "$35", "$35.50". */
export function dollars(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${whole ? String(cents / 100) : (cents / 100).toFixed(2)}`;
}

/** "09:00". */
function clock(minute: number): string {
  const hours = Math.floor(minute / 60);
  return `${String(hours).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** The fact, trimmed to its limits and checked (`amountsCents` from its own words). */
function factOf(ref: ShopFactRef, kind: ShopFact['kind'], label: string, text: string): ShopFact {
  const words = text.slice(0, CLIENT_ANSWER_LIMITS.factText);
  return ShopFactSchema.parse({
    ref,
    kind,
    label: label.slice(0, CLIENT_ANSWER_LIMITS.factLabel),
    text: words,
    amountsCents: dollarAmountsIn(words).slice(0, 4),
  });
}

function priceOf(service: Pick<ServiceRow, 'priceFromCents' | 'priceToCents'>): string {
  const { priceFromCents: from, priceToCents: to } = service;
  if (from === null) return 'price on request';
  if (to === null || to === from) return dollars(from);
  return `${dollars(from)} to ${dollars(to)}`;
}

/**
 * The business's facts an answer may use (AC-X-250), in the caller's transaction (the worker's
 * tenant transaction). The same data always gives the same facts in the same order.
 */
export async function shopFactsIn(tx: TenantTx): Promise<ShopFact[]> {
  const tenant = await findCurrentTenant(tx);
  if (tenant === undefined) return [];
  const facts: ShopFact[] = [];
  const services = (await listServices(tx))
    .filter((service) => service.active)
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, MAX_SERVICES);
  for (const service of services) {
    facts.push(
      factOf(
        `service:${service.id}`,
        'service',
        service.name,
        `${service.name}: ${priceOf(service)}, ${String(service.durationMinutes)} minutes`,
      ),
    );
    const terms = depositTermsFor(service, tenant);
    if (terms !== null) {
      const back = `refunded when cancelled at least ${String(terms.refundHours)} hours ahead`;
      const who =
        tenant.depositAudience === 'everyone' ? '' : ' (new clients and after a missed visit)';
      facts.push(
        factOf(
          `deposit:${service.id}`,
          'deposit',
          `${service.name} deposit`,
          terms.kind === 'deposit'
            ? `Booking ${service.name} takes a ${dollars(terms.amountCents)} deposit${who}, ${back}.`
            : `Booking ${service.name} keeps a card on file${who}; nothing is charged when cancelled at least ${String(terms.refundHours)} hours ahead.`,
        ),
      );
    }
  }
  const hours = await openingHoursIn(tx);
  if (hours !== null) facts.push(factOf('hours', 'hours', 'Opening hours', hours));
  if (tenant.publicAddress !== null && tenant.publicAddress.trim() !== '') {
    facts.push(factOf('address', 'address', 'Address', `The address: ${tenant.publicAddress}`));
  }
  const policy = [cancellationSentenceOf(tenant), tenant.cancellationPolicy]
    .filter((part): part is string => part !== null && part.trim() !== '')
    .join(' ');
  if (policy !== '') facts.push(factOf('policy', 'policy', 'Cancellation policy', policy));
  const saved = await listMemoryFacts(tx, {
    subjectType: 'business',
    status: 'active',
    sensitive: false,
    limit: MAX_SAVED,
  });
  for (const fact of saved) {
    const key = fact.key.replaceAll(/[_-]+/g, ' ').trim();
    facts.push(factOf(`saved:${fact.id}`, 'saved', key, `${key}: ${fact.value}`));
  }
  return facts.slice(0, CLIENT_ANSWER_LIMITS.facts);
}

/**
 * When the business is open (any active staff member working), by weekday in local time, each
 * stretch on its own so a gap between shifts is never called open: "Mon 09:00-12:00, 14:00-19:00;
 * Tue …; Sun closed". `null`: no hours set.
 */
async function openingHoursIn(tx: TenantTx): Promise<string | null> {
  const staff = (await listStaffMembers(tx)).filter((member) => member.active);
  const rows = await listWorkingHoursOf(
    tx,
    staff.map((member) => StaffMemberIdSchema.parse(member.id)),
  );
  if (rows.length === 0) return null;
  const days = WEEKDAYS.map((name, index) => {
    const day = rows.filter((row) => row.weekday === index + 1);
    if (day.length === 0) return `${name} closed`;
    const merged: { start: number; end: number }[] = [];
    for (const row of [...day].sort((a, b) => a.startMinute - b.startMinute)) {
      const last = merged.at(-1);
      if (last !== undefined && row.startMinute <= last.end) {
        last.end = Math.max(last.end, row.endMinute);
      } else {
        merged.push({ start: row.startMinute, end: row.endMinute });
      }
    }
    return `${name} ${merged.map((span) => `${clock(span.start)}-${clock(span.end)}`).join(', ')}`;
  });
  return `Open (local time): ${days.join('; ')}.`;
}

/** Why a drafted answer was not kept (AC-X-251), for the worker's log. */
export type AnswerProblem = 'no_fact' | 'unknown_fact' | 'amount' | 'contact' | 'shape';

/**
 * A drafted answer checked against the facts it cites (AC-X-251): every reference one of the
 * pack's, every dollar amount one a cited fact states, no link, email or phone number, and the
 * answer's limits. The words are the model's; the facts' labels are the domain's.
 */
export function checkClientAnswer(
  draft: { words: string; refs: readonly ShopFactRef[] },
  facts: readonly ShopFact[],
): { kind: 'kept'; answer: ClientAnswer } | { kind: 'not_kept'; problem: AnswerProblem } {
  if (draft.refs.length === 0) return { kind: 'not_kept', problem: 'no_fact' };
  const cited: ShopFact[] = [];
  for (const ref of new Set(draft.refs)) {
    const fact = facts.find((each) => each.ref === ref);
    if (fact === undefined) return { kind: 'not_kept', problem: 'unknown_fact' };
    cited.push(fact);
  }
  const stated = new Set(cited.flatMap((fact) => fact.amountsCents));
  if (dollarAmountsIn(draft.words).some((cents) => !stated.has(cents))) {
    return { kind: 'not_kept', problem: 'amount' };
  }
  // A percent ("10% off", a fee of 50%) only as a cited fact says it; no money spelled out and
  // no deal a cited fact doesn't name.
  const citedText = cited.map((fact) => fact.text).join('\n');
  const percents = new Set(percentsIn(citedText));
  if (
    percentsIn(draft.words).some((percent) => !percents.has(percent)) ||
    unbackedMoneyOrDeal(draft.words, citedText)
  ) {
    return { kind: 'not_kept', problem: 'amount' };
  }
  if (holdsContactOrLink(draft.words)) return { kind: 'not_kept', problem: 'contact' };
  const answer = ClientAnswerSchema.safeParse({
    words: draft.words,
    facts: cited.map((fact) => ({ ref: fact.ref, label: fact.label })),
  });
  return answer.success
    ? { kind: 'kept', answer: answer.data }
    : { kind: 'not_kept', problem: 'shape' };
}
