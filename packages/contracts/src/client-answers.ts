import { z } from 'zod';

// Answers from the shop's facts (S82a, ADR-0074): for a client's question, one forced call on
// the routine route drafts an answer from facts the domain chose (the business's services and
// prices, opening hours, address, policy, deposit terms and saved facts), never from what the
// model knows. The domain checks the answer against the facts it cites, and a person sends it.

export const CLIENT_ANSWER_LIMITS = {
  /** The facts the model is shown, at most. */
  facts: 40,
  /** The facts one answer may cite. */
  cited: 6,
  /** The answer's words at most: the reply's 300 leaves room for the disclosure's line. */
  words: 240,
  /** One fact's label and text at most. */
  factLabel: 80,
  factText: 400,
  /** The tokens one answer may use, and its words at most. */
  maxTokens: 3_000,
  maxOutputTokens: 300,
} as const;

/** Where a fact comes from (AC-X-250). */
export const SHOP_FACT_KINDS = [
  'service',
  'hours',
  'address',
  'policy',
  'deposit',
  'saved',
] as const;
export const ShopFactKindSchema = z.enum(SHOP_FACT_KINDS);
export type ShopFactKind = z.infer<typeof ShopFactKindSchema>;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/**
 * A fact's reference, as an answer keeps it: a service's (`service:<id>`) or its deposit's
 * (`deposit:<serviceId>`), a saved fact's (`saved:<id>`), or the business's hours, address or
 * policy. Ids only: a reference never holds words.
 */
export const ShopFactRefSchema = z
  .string()
  .regex(new RegExp(`^(?:(?:service|deposit|saved):${UUID}|hours|address|policy)$`));
export type ShopFactRef = z.infer<typeof ShopFactRefSchema>;

/**
 * One fact of the shop, as the domain wrote it: what *Why?* calls it (`label`), what the model
 * reads (`text`), and the dollar amounts it states in cents (`amountsCents`: an answer may only
 * say an amount a fact it cites states).
 */
export const ShopFactSchema = z
  .object({
    ref: ShopFactRefSchema,
    kind: ShopFactKindSchema,
    label: z.string().min(1).max(CLIENT_ANSWER_LIMITS.factLabel),
    text: z.string().min(1).max(CLIENT_ANSWER_LIMITS.factText),
    amountsCents: z.array(z.int().min(0)).max(4),
  })
  .strict();
export type ShopFact = z.infer<typeof ShopFactSchema>;

/** A fact an answer used, as its card and its reply keep it (AC-X-252). */
export const AnswerFactSchema = z
  .object({ ref: ShopFactRefSchema, label: z.string().min(1).max(CLIENT_ANSWER_LIMITS.factLabel) })
  .strict();
export type AnswerFact = z.infer<typeof AnswerFactSchema>;

/** A checked answer (AC-X-251): its words and the facts it used, at least one. */
export const ClientAnswerSchema = z
  .object({
    words: z.string().trim().min(1).max(CLIENT_ANSWER_LIMITS.words),
    facts: z.array(AnswerFactSchema).min(1).max(CLIENT_ANSWER_LIMITS.cited),
  })
  .strict();
export type ClientAnswer = z.infer<typeof ClientAnswerSchema>;

/**
 * What the card offers when no fact covers the question (AC-X-251): the domain's words, never
 * the model's. Sent unchanged, it is template words (no disclosure).
 */
export const CLIENT_ANSWER_HOLDING =
  "Thanks for your text! I'll check with the team and get back to you.";

/** Which of the card's answers a reply came from (AC-X-253). */
export const ClientReplyFromSchema = z.enum(['answer', 'holding']);
export type ClientReplyFrom = z.infer<typeof ClientReplyFromSchema>;

/**
 * The dollar amounts the words say, in cents (AC-X-251): "$35", "$35.50", "$1,200", "35 dollars".
 * A number without a dollar sign or "dollars" (a time, a count) is no amount.
 */
export function dollarAmountsIn(words: string): number[] {
  const amounts: number[] = [];
  const toCents = (whole: string, cents: string | undefined) =>
    Number(whole.replaceAll(',', '')) * 100 + (cents === undefined ? 0 : Number(cents));
  for (const match of words.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?/g)) {
    amounts.push(toCents(match[1] ?? '0', match[2]));
  }
  for (const match of words.matchAll(
    /\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?\s*(?:dollars?|bucks|usd)\b/gi,
  )) {
    amounts.push(toCents(match[1] ?? '0', match[2]));
  }
  return amounts;
}

/** Whether the words hold a link, an email address or a phone number (AC-X-251). */
export function holdsContactOrLink(words: string): boolean {
  return (
    /\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|us|app)\b/i.test(words) ||
    /[^\s@]+@[^\s@]+\.[^\s@]+/.test(words) ||
    /(?:\+?\d[\s().-]?){7,}/.test(words)
  );
}
