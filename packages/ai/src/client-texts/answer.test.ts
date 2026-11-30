import type { ShopFact, TenantId } from '@pepper/contracts';
import { describe, expect, it, vi } from 'vitest';
import { LlmError } from '../errors.js';
import { ScriptedProvider, scriptedResponse } from '../scripted-provider.js';
import {
  CLIENT_ANSWER_INSTRUCTIONS,
  answerClientText,
  clientAnswerRequest,
  draftFrom,
} from './answer.js';

// The answer writer on the fakes (S82a, ADR-0074; AC-X-250, AC-X-251): one forced tool call on
// the routine model, metered, shown the question as untrusted data and the facts by label only;
// an answer is kept only when it checks against the facts it cites, else the holding reply.

const TENANT = '0199f0a4-7c1e-7d2a-9b3c-4d5e6f700001' as TenantId;
const FADE = '0199f0a4-7c1e-7d2a-9b3c-4d5e6f7000b1';
const FACTS: ShopFact[] = [
  {
    ref: `service:${FADE}`,
    kind: 'service',
    label: 'Fade',
    text: 'Fade: $35, 30 minutes',
    amountsCents: [3500],
  },
  {
    ref: 'hours',
    kind: 'hours',
    label: 'Opening hours',
    text: 'Open (local time): Sat 09:00-17:00.',
    amountsCents: [],
  },
];
const reply = (value: unknown) =>
  scriptedResponse({
    toolCalls: [
      {
        id: 'c1',
        name: 'answer_client_text',
        arguments: typeof value === 'string' ? value : JSON.stringify(value),
      },
    ],
    usage: { inputTokens: 700, cachedInputTokens: 0, outputTokens: 40 },
  });

function deps(provider: ScriptedProvider, reservation: 'ok' | 'none' = 'ok') {
  const settled: number[] = [];
  const reserve = vi.fn(() =>
    Promise.resolve(
      reservation === 'none'
        ? null
        : {
            state: 'ok' as const,
            settle: (tokens: number) => {
              settled.push(tokens);
              return Promise.resolve();
            },
          },
    ),
  );
  return { deps: { provider, reserve }, reserve, settled };
}

describe('clientAnswerRequest (AC-X-250)', () => {
  it('is one forced call on the routine model, facts by label, the text untrusted', () => {
    const request = clientAnswerRequest('How much is a fade?', FACTS);
    expect(request).toMatchObject({
      route: 'routine',
      toolChoice: 'required',
      instructions: CLIENT_ANSWER_INSTRUCTIONS,
      tools: [{ name: 'answer_client_text' }],
    });
    expect(JSON.parse(String(request.messages[0]?.content))).toEqual({
      facts: [
        { label: 'f1', fact: 'Fade: $35, 30 minutes' },
        { label: 'f2', fact: 'Open (local time): Sat 09:00-17:00.' },
      ],
      text: { untrusted: true, text: 'How much is a fade?' },
    });
    // The references stay in the domain.
    expect(JSON.stringify(request)).not.toContain(FADE);
    expect(CLIENT_ANSWER_INSTRUCTIONS).toContain('set answer to null');
  });
});

describe('draftFrom', () => {
  it('puts labels back as references, and refuses a label not offered', () => {
    expect(draftFrom({ answer: ' A fade is $35. ', facts: ['f1'] }, FACTS)).toEqual({
      words: 'A fade is $35.',
      refs: [`service:${FADE}`],
    });
    expect(draftFrom({ answer: null, facts: [] }, FACTS)).toEqual({ words: null, refs: [] });
    expect(draftFrom({ answer: 'Hi', facts: ['f9'] }, FACTS)).toBeNull();
    expect(draftFrom({ answer: 'Hi', facts: ['f1'], extra: 1 }, FACTS)).toBeNull();
  });
});

describe('answerClientText (AC-X-251)', () => {
  it('keeps a checked answer, with the labels the domain wrote, and settles what it used', async () => {
    const provider = new ScriptedProvider([
      reply({ answer: 'A fade is $35 and takes about 30 minutes.', facts: ['f1'] }),
    ]);
    const d = deps(provider);
    expect(await answerClientText(d.deps, TENANT, 'How much is a fade?', FACTS)).toEqual({
      kind: 'answer',
      answer: {
        words: 'A fade is $35 and takes about 30 minutes.',
        facts: [{ ref: `service:${FADE}`, label: 'Fade' }],
      },
      tokens: 740,
    });
    expect(d.reserve).toHaveBeenCalledWith(TENANT, 3000);
    expect(d.settled).toEqual([740]);
  });

  it('gives the holding reply when no fact covers it, or a price is made up', async () => {
    const none = new ScriptedProvider([reply({ answer: null, facts: [] })]);
    expect(await answerClientText(deps(none).deps, TENANT, 'Do you do nails?', FACTS)).toEqual({
      kind: 'holding',
      reason: 'no_fact',
      tokens: 740,
    });
    const invented = new ScriptedProvider([
      reply({ answer: 'A fade is $30 today!', facts: ['f1'] }),
    ]);
    expect(await answerClientText(deps(invented).deps, TENANT, 'Fade price?', FACTS)).toMatchObject(
      {
        kind: 'holding',
        reason: 'amount',
      },
    );
    const uncited = new ScriptedProvider([reply({ answer: 'We open at 9.', facts: [] })]);
    expect(await answerClientText(deps(uncited).deps, TENANT, 'When?', FACTS)).toMatchObject({
      kind: 'holding',
      reason: 'no_fact',
    });
  });

  it('refuses what is not an answer, and calls nothing without facts or a budget', async () => {
    for (const value of ['not json', { answer: 'Hi', facts: ['f7'] }]) {
      const provider = new ScriptedProvider([reply(value)]);
      expect(await answerClientText(deps(provider).deps, TENANT, 'Hi?', FACTS)).toMatchObject({
        kind: 'holding',
        reason: 'refused',
      });
    }
    const silent = new ScriptedProvider([]);
    expect(await answerClientText(deps(silent).deps, TENANT, 'Hi?', [])).toEqual({
      kind: 'holding',
      reason: 'no_fact',
      tokens: 0,
    });
    expect(await answerClientText(deps(silent, 'none').deps, TENANT, 'Hi?', FACTS)).toEqual({
      kind: 'no_budget',
    });
    expect(silent.requests).toHaveLength(0);
  });

  it('settles nothing used and throws when the provider fails', async () => {
    const provider = new ScriptedProvider([new LlmError('unavailable', 'down')]);
    const d = deps(provider);
    await expect(answerClientText(d.deps, TENANT, 'Hi?', FACTS)).rejects.toBeInstanceOf(LlmError);
    expect(d.settled).toEqual([0]);
  });
});
