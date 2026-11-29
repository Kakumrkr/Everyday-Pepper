import { describe, expect, it } from 'vitest';
import {
  CLIENT_ANSWER_HOLDING,
  ClientAnswerSchema,
  ShopFactRefSchema,
  dollarAmountsIn,
  holdsContactOrLink,
} from './client-answers.js';
import { ClientTextReplyRequestSchema } from './sms.js';
import { AUTONOMY_ACTIONS, levelAllowed } from './trust.js';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('answers from the shop facts (S82a, AC-X-251)', () => {
  it('reads dollar amounts, never a time or a count', () => {
    expect(dollarAmountsIn('A fade is $35, a beard trim $15.50.')).toEqual([3500, 1550]);
    expect(dollarAmountsIn('Colour from $1,200 or 40 dollars')).toEqual([120000, 4000]);
    expect(dollarAmountsIn('Open 9 to 7, 2 chairs, 30 min')).toEqual([]);
  });

  it('finds a link, an email or a phone number, not hours or an address', () => {
    expect(holdsContactOrLink('Book at https://x.test')).toBe(true);
    expect(holdsContactOrLink('see southside.com')).toBe(true);
    expect(holdsContactOrLink('mail hi@shop.test')).toBe(true);
    expect(holdsContactOrLink('call (555) 201-3344')).toBe(true);
    expect(holdsContactOrLink('We are at 120 Main St, open 09:00-19:00 Mon to Sat.')).toBe(false);
    // A suite and a ZIP side by side are no phone number (S82a review).
    expect(holdsContactOrLink('1200 Park Ave Suite 200 10029')).toBe(false);
    expect(holdsContactOrLink('Text 718.555.0142')).toBe(true);
  });

  it('keeps references to ids and the three named facts only', () => {
    for (const ref of [
      `service:${ID}`,
      `deposit:${ID}`,
      `saved:${ID}`,
      'hours',
      'address',
      'policy',
    ]) {
      expect(ShopFactRefSchema.safeParse(ref).success).toBe(true);
    }
    for (const ref of ['service:fade', `client:${ID}`, 'hours ', 'f1']) {
      expect(ShopFactRefSchema.safeParse(ref).success).toBe(false);
    }
  });

  it('needs at least one fact and fits 240 characters', () => {
    const fact = { ref: 'hours', label: 'Opening hours' };
    expect(ClientAnswerSchema.safeParse({ words: 'Open till 7', facts: [] }).success).toBe(false);
    expect(ClientAnswerSchema.safeParse({ words: 'x'.repeat(241), facts: [fact] }).success).toBe(
      false,
    );
    expect(ClientAnswerSchema.safeParse({ words: 'Open till 7', facts: [fact] }).success).toBe(
      true,
    );
    expect(CLIENT_ANSWER_HOLDING.length).toBeLessThan(240);
  });

  it('names its card when a reply comes from an answer (AC-X-253)', () => {
    expect(ClientTextReplyRequestSchema.safeParse({ body: 'Hi', from: 'answer' }).success).toBe(
      false,
    );
    expect(
      ClientTextReplyRequestSchema.safeParse({ body: 'Hi', from: 'answer', feedItemId: ID })
        .success,
    ).toBe(true);
  });

  it('asks only, on the dial (AC-X-252)', () => {
    expect(AUTONOMY_ACTIONS['message.client_answer'].defaultLevel).toBe('ask');
    expect(levelAllowed('message.client_answer', 'notify')).toBe(false);
    expect(levelAllowed('message.client_answer', 'auto')).toBe(false);
  });
});
