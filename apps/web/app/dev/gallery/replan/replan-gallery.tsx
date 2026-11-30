'use client';

import type { ChangeSide } from '@pepper/contracts';
import { ReplanCard, ReplanItem, ReplanRow, type ChangeCardProps } from '@pepper/ui';

// The day re-plan card (S83, ADR-0075; AC-X-259) in each state, on made-up Southside Cuts
// visits: what Home shows when Jess takes the day off, for the screenshot tests and the
// walkthrough. Nothing here reaches the api.

const NY = 'America/New_York';
/** Monday 30 November 2026, 7:00 in New York. */
const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const id = (n: number) => `0199f0a4-7c1e-7d2a-9b3c-4d5e6f70${String(n).padStart(4, '0')}`;

function visit(n: number, clientName: string, serviceName: string, time: string): ChangeSide {
  return {
    bookingId: id(500 + n),
    clientId: id(600 + n),
    clientName,
    serviceName,
    staffName: 'Jess',
    date: '2026-11-30',
    time,
    endTime: time,
  };
}

const ANA = visit(1, 'Ana R.', 'Skin fade', '10:00');
// The top-up's case: a long name and a long service wrap at 375 px, never cut off.
const ALEXANDRIA = visit(
  2,
  'Alexandria Montgomery-F.',
  'Balayage, gloss and blow-dry finish',
  '13:30',
);
const DARIUS = visit(3, 'Darius H.', 'Beard trim', '16:00');
const TIME_OFF = id(700);

function row(
  before: ChangeSide | null,
  after: ChangeSide,
  overrides: Partial<ChangeCardProps> = {},
): ChangeCardProps {
  return {
    action: after['replanKind'] === 'ask' ? 'message.client' : 'booking.move',
    status: 'proposed',
    summary: null,
    before,
    after: { ...after, replanTimeOffId: TIME_OFF },
    emails: [],
    undoUntil: null,
    canDecide: true,
    canUndo: false,
    timeZone: NY,
    now: NOW,
    onApprove: () => undefined,
    onReject: () => undefined,
    onUndo: () => undefined,
    ...overrides,
  };
}

const WAITING = [
  row(ANA, { ...ANA, staffName: 'Marco', replanKind: 'colleague' }),
  row(ALEXANDRIA, { ...ALEXANDRIA, date: '2026-12-01', time: '09:00', replanKind: 'later' }),
  row(null, { ...DARIUS, replanKind: 'ask' }),
];

const PART_DONE = [
  row(
    ANA,
    { ...ANA, staffName: 'Marco', replanKind: 'colleague' },
    {
      status: 'done',
      canDecide: false,
      canUndo: true,
      undoUntil: '2026-11-30T12:05:00.000Z',
    },
  ),
  row(
    ALEXANDRIA,
    { ...ALEXANDRIA, date: '2026-12-01', time: '09:00', replanKind: 'later' },
    {
      status: 'rejected',
      canDecide: false,
    },
  ),
  row(null, { ...DARIUS, replanKind: 'ask' }),
];

export function ReplanGallery() {
  return (
    <div className="min-h-dvh bg-bg text-ink">
      <main className="mx-auto flex max-w-2xl flex-col gap-8 px-5 py-8">
        <header className="flex flex-col gap-2">
          <p className="m-0 type-label text-ink-2">Pepper · component gallery (S83)</p>
          <h1 className="m-0 type-display">Day re-plan</h1>
          <p className="m-0 type-body text-ink-2">Jess takes today off with three visits booked.</p>
        </header>
        <section
          aria-label="Waiting"
          className="flex flex-col gap-2"
          data-testid="gallery-replan-waiting"
        >
          <ReplanCard staffName="Jess" visits={3} pending={3} onApproveAll={() => undefined}>
            {WAITING.map((props, index) => (
              <ReplanItem key={index}>
                <ReplanRow {...props} />
              </ReplanItem>
            ))}
          </ReplanCard>
        </section>
        <section
          aria-label="Some decided"
          className="flex flex-col gap-2"
          data-testid="gallery-replan-decided"
        >
          <ReplanCard staffName="Jess" visits={3} pending={1} onApproveAll={() => undefined}>
            {PART_DONE.map((props, index) => (
              <ReplanItem key={index}>
                <ReplanRow {...props} />
              </ReplanItem>
            ))}
          </ReplanCard>
        </section>
      </main>
    </div>
  );
}
