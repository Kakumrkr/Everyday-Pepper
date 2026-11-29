'use client';

import { FeedItemSchema, type ClientTextCardOutcomeSchema } from '@pepper/contracts';
import type { z } from 'zod';
import { ClientTextCards, type ClientTextItem } from '@pepper/ui';

// Every client text card outcome on stubbed readings (S82a top-up, AC-X-255): what Home shows
// once Pepper read a text, without a model, so the screenshot tests and the walkthrough see each
// state. Southside Cuts' made-up client and visits; nothing here reaches the api.

const NY = 'America/New_York';
/** Monday 30 November 2026, 10:00 in New York. */
const NOW = Date.parse('2026-11-30T15:00:00.000Z');
const FADE = '0199f0a4-7c1e-7d2a-9b3c-4d5e6f700502';

/** One card, its outcome as the worker stored it (`undefined`: not read). */
function card(
  index: number,
  body: string,
  outcome: z.input<typeof ClientTextCardOutcomeSchema> | undefined,
  nextVisitStartsAt: string | null = '2026-12-01T19:00:00.000Z',
): ClientTextItem {
  const id = (n: number) => `0199f0a4-7c1e-7d2a-9b3c-4d5e6f70${String(n).padStart(4, '0')}`;
  return FeedItemSchema.parse({
    id: id(index + 100),
    status: 'suggestion',
    day: '2026-11-30',
    kind: 'client_text',
    payload: {
      textId: id(index + 200),
      receivedAt: '2026-11-30T14:42:00.000Z',
      count: 1,
      nextVisitStartsAt,
      body,
      ...(outcome === undefined ? {} : { outcome }),
    },
    subjects: {
      staffMemberId: null,
      clientId: id(index + 300),
      bookingId: nextVisitStartsAt === null ? null : id(index + 400),
      serviceId: null,
    },
    names: { staff: 'Marcus', client: 'Darius H.', service: 'Fade' },
    proposalId: null,
    expiresAt: '2026-12-07T14:42:00.000Z',
    createdAt: '2026-11-30T14:42:00.000Z',
  }) as ClientTextItem;
}

export const CLIENT_TEXT_CARDS: readonly { title: string; item: ClientTextItem }[] = [
  { title: 'Not read', item: card(1, 'Is parking easy near you?', undefined) },
  { title: 'Confirmed', item: card(2, 'Yes, see you tomorrow!', { kind: 'confirmed' }) },
  {
    title: 'Told staff',
    item: card(3, 'Running 10 late, sorry', { kind: 'told_staff', minutesLate: 10 }),
  },
  {
    title: 'Cancel waiting',
    item: card(4, 'Can’t make it, cancel please', { kind: 'cancel_waiting' }),
  },
  {
    title: 'Move waiting',
    item: card(5, 'Can I come Wednesday at 3 instead?', {
      kind: 'move_waiting',
      to: '2026-12-02T20:00:00.000Z',
    }),
  },
  {
    title: 'Free times',
    item: card(6, 'Any chance of Wednesday?', {
      kind: 'free_times',
      times: ['2026-12-02T15:00:00.000Z', '2026-12-02T15:30:00.000Z', '2026-12-02T18:00:00.000Z'],
    }),
  },
  { title: 'Which visit', item: card(7, 'Can we move it?', { kind: 'which_visit' }) },
  {
    title: 'Answer',
    item: card(
      8,
      'How much is a fade, and do I pay a deposit?',
      {
        kind: 'answer',
        answer: {
          words:
            'A fade is $35 and takes 30 minutes. Booking it takes a $10 deposit, refunded if you cancel at least 24 hours ahead.',
          facts: [
            { ref: `service:${FADE}`, label: 'Fade' },
            { ref: `deposit:${FADE}`, label: 'Fade deposit' },
          ],
        },
      },
      null,
    ),
  },
  {
    title: 'Holding reply',
    item: card(9, 'Do you sell beard oil?', { kind: 'holding' }, null),
  },
];

const ignore = () => Promise.resolve(null);

export function ClientTextsGallery() {
  return (
    <div className="min-h-dvh bg-bg text-ink">
      <main className="mx-auto flex max-w-2xl flex-col gap-8 px-5 py-8">
        <header className="flex flex-col gap-2">
          <p className="m-0 type-label text-ink-2">Pepper · component gallery (S82a)</p>
          <h1 className="m-0 type-display">Texts from clients</h1>
          <p className="m-0 type-body text-ink-2">
            Every card a read text can show, on stubbed readings.
          </p>
        </header>
        {CLIENT_TEXT_CARDS.map(({ title, item }) => (
          <section
            key={item.id}
            aria-label={title}
            className="flex flex-col gap-2"
            data-testid={`gallery-client-text-${title.toLowerCase().replaceAll(' ', '-')}`}
          >
            <ClientTextCards
              items={[item]}
              businessName="Southside Cuts"
              timeZone={NY}
              now={NOW}
              onReply={() => Promise.resolve({ ok: false, message: 'The gallery sends nothing.' })}
              onUndo={() => Promise.resolve({ error: 'The gallery sends nothing.' })}
              onDone={ignore}
              renderClientLink={() => null}
            />
          </section>
        ))}
      </main>
    </div>
  );
}
