'use client';

import { FeedItemSchema, type FeedSettings } from '@pepper/contracts';
import { FeedSuggestions, type BoardItem } from '@pepper/ui';

// Home's due-regular cards (S84, ADR-0076; AC-X-263) on made-up Southside Cuts clients: one
// regular on their own card, and three grouped, each saying in one line why their day was
// chosen. For the screenshot tests and the walkthrough; nothing here reaches the api.

const NY = 'America/New_York';
/** Monday 30 November 2026, 7:00 in New York. */
const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const OPEN: FeedSettings = { suggestionsPaused: false, disabledKinds: [], morningHour: null };
const id = (n: number) => `0199f0a4-7c1e-7d2a-9b3c-4d5e6f71${String(n).padStart(4, '0')}`;

function due(
  n: number,
  client: string,
  service: string,
  lastVisitAt: string,
  rhythm: { basis: 'client_median' | 'service'; from: number; to: number; interval: number },
  valueCents: number | null,
): BoardItem {
  // The days the rule would give (ADR-0076): due at the usual gap, slipping past the range.
  const plus = (days: number) =>
    new Date(Date.parse(lastVisitAt) + days * 86_400_000).toISOString().slice(0, 10);
  const dueOn = plus(rhythm.interval);
  return {
    ...FeedItemSchema.parse({
      id: id(n),
      status: 'suggestion',
      proposalId: null,
      kind: 'rebooking_due',
      day: dueOn,
      expiresAt: '2026-12-31T05:00:00.000Z',
      createdAt: '2026-11-30T11:00:00.000Z',
      payload: {
        lastVisitAt,
        intervalDays: rhythm.interval,
        basis: rhythm.basis,
        dueOn,
        usualFromDays: rhythm.from,
        usualToDays: rhythm.to,
        slippingOn: plus(Math.max(rhythm.to, rhythm.interval + 7)),
      },
      subjects: { staffMemberId: id(900), clientId: id(800 + n), bookingId: null, serviceId: null },
      names: { staff: 'Jess', client, service },
    }),
    valueCents,
  };
}

// Every 5 to 6 weeks, last in 8 weeks ago: the playbook's own example.
const MARCUS = due(
  1,
  'Marcus Bell',
  'Skin fade',
  '2026-10-05T15:00:00.000Z',
  { basis: 'client_median', from: 35, to: 42, interval: 38 },
  4500,
);
const GROUP = [
  due(
    2,
    'Ana R.',
    'Beard trim',
    '2026-11-16T15:00:00.000Z',
    { basis: 'client_median', from: 7, to: 10, interval: 8 },
    2500,
  ),
  // The longest line: a long name, two visits so far, the service's range named.
  due(
    3,
    'Alexandria Montgomery-F.',
    'Balayage, gloss and blow-dry finish',
    '2026-09-28T15:00:00.000Z',
    { basis: 'service', from: 42, to: 70, interval: 56 },
    18000,
  ),
  due(
    4,
    'Darius H.',
    'Skin fade',
    '2026-10-12T15:00:00.000Z',
    { basis: 'client_median', from: 21, to: 22, interval: 21 },
    4500,
  ),
];

function Suggestions({ items, testId }: { items: readonly BoardItem[]; testId: string }) {
  return (
    <div data-testid={testId}>
      <FeedSuggestions
        items={items}
        settings={OPEN}
        canChangeSettings
        askToTurnOff={null}
        timeZone={NY}
        now={NOW}
        actionFor={() => ({ label: 'Draft a note', href: '#client' })}
        renderAction={(action) => (
          <a href={action.href} className="type-body">
            {action.label}
          </a>
        )}
        onClose={() => Promise.resolve(null)}
        onSettings={() => Promise.resolve(null)}
      />
    </div>
  );
}

export function DueGallery() {
  return (
    <div className="min-h-dvh bg-bg text-ink">
      <main className="mx-auto flex max-w-2xl flex-col gap-8 px-5 py-8">
        <header className="flex flex-col gap-2">
          <p className="m-0 type-label text-ink-2">Pepper · component gallery (S84)</p>
          <h1 className="m-0 type-display">Due regulars</h1>
          <p className="m-0 type-body text-ink-2">
            Each regular&rsquo;s day comes from their own rhythm.
          </p>
        </header>
        <Suggestions items={[MARCUS]} testId="gallery-due-single" />
        <Suggestions items={GROUP} testId="gallery-due-group" />
      </main>
    </div>
  );
}
