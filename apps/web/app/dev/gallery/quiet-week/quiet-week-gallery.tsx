'use client';

import type { ChangeSide } from '@pepper/contracts';
import { QuietCard, QuietRow, ReplanItem, type ChangeCardProps } from '@pepper/ui';

// The quiet-week card (S85, ADR-0077; AC-X-267, AC-X-268) in each state, on made-up Southside
// Cuts regulars: what Home shows when next Thursday looks thin, for the screenshot tests and the
// walkthrough. Nothing here reaches the api.

const NY = 'America/New_York';
/** Monday 30 November 2026, 7:00 in New York. */
const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const id = (n: number) => `0199f0a4-7c1e-7d2a-9b3c-4d5e6f70${String(n).padStart(4, '0')}`;

const DAY = {
  quietDay: '2026-12-10',
  quietBooked: 20,
  quietForecast: 40,
  quietUsual: 75,
};

function regular(
  n: number,
  clientName: string,
  serviceName: string,
  time: string,
  rhythm: ChangeSide,
): ChangeSide {
  return {
    clientId: id(600 + n),
    clientName,
    serviceName,
    staffName: 'Jess',
    date: '2026-12-10',
    time,
    ...DAY,
    ...rhythm,
  };
}

// The top-up's case: the first asked has a long name, and the line wraps at 375 px.
const ALEXANDRIA = regular(1, 'Alexandria Montgomery-F.', 'Balayage and gloss', '10:00', {
  rhythmBasis: 'client_median',
  rhythmInterval: 38,
  rhythmFrom: 35,
  rhythmTo: 42,
  lastVisitAt: '2026-10-05T14:00:00.000Z',
});
const DARIUS = regular(2, 'Darius H.', 'Skin fade', '13:30', {
  rhythmBasis: 'client_median',
  rhythmInterval: 21,
  rhythmFrom: 18,
  rhythmTo: 24,
  lastVisitAt: '2026-10-26T14:00:00.000Z',
});
const ANA = regular(3, 'Ana R.', 'Color touch-up', '16:00', {
  rhythmBasis: 'service',
  rhythmInterval: 42,
  rhythmFrom: 32,
  rhythmTo: 53,
  lastVisitAt: '2026-10-12T14:00:00.000Z',
});

function row(after: ChangeSide, overrides: Partial<ChangeCardProps> = {}): ChangeCardProps {
  return {
    action: 'message.rebooking_nudge',
    status: 'proposed',
    summary: null,
    before: null,
    after,
    emails: [{ template: 'rebooking_nudge', clientId: String(after['clientId']) }],
    undoUntil: null,
    canDecide: true,
    canUndo: false,
    timeZone: NY,
    now: NOW,
    onApprove: () => undefined,
    onReject: () => undefined,
    onUndo: () => undefined,
    onWhy: () => undefined,
    ...overrides,
  };
}

const WAITING = [row(ALEXANDRIA), row(DARIUS), row(ANA)];
const PART_SENT = [
  row(ALEXANDRIA, {
    status: 'done',
    canDecide: false,
    canUndo: true,
    undoUntil: '2026-11-30T12:05:00.000Z',
  }),
  row(DARIUS, { status: 'rejected', canDecide: false }),
  row(ANA),
];
// A shop new on Pepper: no forecast yet, the booked share only.
const NEW_SHOP = { ...DARIUS, quietForecast: null, quietUsual: null, quietBooked: 10 };

export function QuietWeekGallery() {
  return (
    <div className="min-h-dvh bg-bg text-ink">
      <main className="mx-auto flex max-w-2xl flex-col gap-8 px-5 py-8">
        <header className="flex flex-col gap-2">
          <p className="m-0 type-label text-ink-2">Pepper · component gallery (S85)</p>
          <h1 className="m-0 type-display">Quiet-week plan</h1>
          <p className="m-0 type-body text-ink-2">Next Thursday looks thin.</p>
        </header>
        <section
          aria-label="Waiting"
          className="flex flex-col gap-2"
          data-testid="gallery-quiet-waiting"
        >
          <QuietCard
            first={ALEXANDRIA}
            regulars={3}
            pending={3}
            now={NOW}
            onSendAll={() => undefined}
          >
            {WAITING.map((props, index) => (
              <ReplanItem key={index}>
                <QuietRow {...props} />
              </ReplanItem>
            ))}
          </QuietCard>
        </section>
        <section
          aria-label="Some sent"
          className="flex flex-col gap-2"
          data-testid="gallery-quiet-sent"
        >
          <QuietCard
            first={ALEXANDRIA}
            regulars={3}
            pending={1}
            now={NOW}
            onSendAll={() => undefined}
          >
            {PART_SENT.map((props, index) => (
              <ReplanItem key={index}>
                <QuietRow {...props} />
              </ReplanItem>
            ))}
          </QuietCard>
        </section>
        <section
          aria-label="New on Pepper"
          className="flex flex-col gap-2"
          data-testid="gallery-quiet-new"
        >
          <QuietCard first={NEW_SHOP} regulars={1} pending={1} now={NOW}>
            <ReplanItem>
              <QuietRow {...row(NEW_SHOP)} />
            </ReplanItem>
          </QuietCard>
        </section>
      </main>
    </div>
  );
}
