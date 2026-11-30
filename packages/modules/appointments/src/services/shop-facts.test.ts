import type { ShopFact } from '@pepper/contracts';
import { describe, expect, it } from 'vitest';
import { checkClientAnswer, dollars } from './shop-facts.js';

const FADE = '0f8fad5b-d9cb-469f-a165-70867728950e';
const FACTS: ShopFact[] = [
  {
    ref: `service:${FADE}`,
    kind: 'service',
    label: 'Fade',
    text: 'Fade: $35, 30 minutes',
    amountsCents: [3500],
  },
  {
    ref: `deposit:${FADE}`,
    kind: 'deposit',
    label: 'Fade deposit',
    text: 'Booking Fade takes a $10 deposit, refunded when cancelled at least 24 hours ahead.',
    amountsCents: [1000],
  },
  {
    ref: 'hours',
    kind: 'hours',
    label: 'Opening hours',
    text: 'Open: Mon 09:00-19:00',
    amountsCents: [],
  },
];

describe('checkClientAnswer (S82a, AC-X-251)', () => {
  it('keeps an answer whose prices its facts state, with their labels', () => {
    expect(
      checkClientAnswer(
        {
          words: 'A fade is $35 and takes 30 minutes, with a $10 deposit.',
          refs: [`service:${FADE}`, `deposit:${FADE}`],
        },
        FACTS,
      ),
    ).toEqual({
      kind: 'kept',
      answer: {
        words: 'A fade is $35 and takes 30 minutes, with a $10 deposit.',
        facts: [
          { ref: `service:${FADE}`, label: 'Fade' },
          { ref: `deposit:${FADE}`, label: 'Fade deposit' },
        ],
      },
    });
  });

  it('never keeps a price no cited fact states, even one another fact states', () => {
    expect(
      checkClientAnswer({ words: 'A fade is $30.', refs: [`service:${FADE}`] }, FACTS),
    ).toEqual({
      kind: 'not_kept',
      problem: 'amount',
    });
    expect(checkClientAnswer({ words: 'The deposit is $10.', refs: ['hours'] }, FACTS)).toEqual({
      kind: 'not_kept',
      problem: 'amount',
    });
  });

  it('never keeps a percent, a deal or money spelled out that no cited fact states (S82a review)', () => {
    const refs = [`service:${FADE}`];
    for (const words of [
      'Fades are 10% off this week!',
      'A fade is twenty dollars for students.',
      'Ask about our student discount.',
      'Fades are half price on Mondays.',
    ]) {
      expect(checkClientAnswer({ words, refs }, FACTS), words).toEqual({
        kind: 'not_kept',
        problem: 'amount',
      });
    }
    const policy: ShopFact = {
      ref: 'policy',
      kind: 'policy',
      label: 'Cancellation policy',
      text: 'No-shows may be charged 50% of the price.',
      amountsCents: [],
    };
    expect(
      checkClientAnswer({ words: 'A no-show may be charged 50%.', refs: ['policy'] }, [policy])
        .kind,
    ).toBe('kept');
  });

  it('needs a fact of the pack, and no link or number to call', () => {
    expect(checkClientAnswer({ words: 'We open at 9.', refs: [] }, FACTS).kind).toBe('not_kept');
    expect(checkClientAnswer({ words: 'We open at 9.', refs: ['address'] }, FACTS)).toEqual({
      kind: 'not_kept',
      problem: 'unknown_fact',
    });
    expect(
      checkClientAnswer({ words: 'Call us at 555 201 3344.', refs: ['hours'] }, FACTS),
    ).toEqual({ kind: 'not_kept', problem: 'contact' });
    expect(checkClientAnswer({ words: 'x'.repeat(241), refs: ['hours'] }, FACTS)).toEqual({
      kind: 'not_kept',
      problem: 'shape',
    });
  });

  it('writes dollars as a price is said', () => {
    expect(dollars(3500)).toBe('$35');
    expect(dollars(1550)).toBe('$15.50');
  });
});
