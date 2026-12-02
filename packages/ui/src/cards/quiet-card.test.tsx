// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChangeCardProps } from './change-card.js';
import { QuietCard, QuietRow, quietLines, quietRhythm } from './quiet-card.js';
import { ReplanItem } from './replan-card.js';

// The quiet-week card (S85, ADR-0077; AC-X-267, AC-X-268).

afterEach(cleanup);

const TZ = 'America/New_York';
// Monday 30 November 2026, 7:00 in New York.
const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const CLIENT = '0199f4b2-7c1e-7a00-8000-0000000000c1';

const maya = {
  clientName: 'Maya',
  serviceName: 'Haircut',
  staffName: 'Jess',
  date: '2026-12-10',
  time: '14:00',
  quietDay: '2026-12-10',
  quietBooked: 20,
  quietForecast: 40,
  quietUsual: 75,
  rhythmBasis: 'client_median',
  rhythmInterval: 38,
  rhythmFrom: 35,
  rhythmTo: 42,
  // Eight weeks back.
  lastVisitAt: '2026-10-05T14:00:00.000Z',
};

function row(overrides: Partial<ChangeCardProps> = {}): ChangeCardProps {
  return {
    action: 'message.rebooking_nudge',
    status: 'proposed',
    summary: null,
    before: null,
    after: maya,
    emails: [{ template: 'rebooking_nudge', clientId: CLIENT }],
    undoUntil: null,
    canDecide: true,
    canUndo: false,
    timeZone: TZ,
    now: NOW,
    onApprove: vi.fn(),
    onReject: vi.fn(),
    onUndo: vi.fn(),
    ...overrides,
  };
}

describe('quietLines', () => {
  it('says the day, its forecast, how full it usually ends up, and who is asked first', () => {
    expect(quietLines(maya, 6, NOW)).toEqual({
      title: 'Thursday, Dec 10 looks 40% full (usually 75%). Offer times to 6 due regulars?',
      first: 'Asks Maya first: usually every 5 to 6 weeks, now 8.',
    });
  });

  it('says the booked share without a forecast, and one regular', () => {
    const lines = quietLines(
      { ...maya, quietForecast: null, quietUsual: null, clientName: 'Ana R.' },
      1,
      NOW,
    );
    expect(lines.title).toBe('Thursday, Dec 10 is 20% booked. Offer times to 1 due regular?');
    expect(lines.first).toBe('Asks Ana R. first: usually every 5 to 6 weeks, now 8.');
  });

  it('names the service’s interval for a two-visit regular, and falls back without a range', () => {
    expect(quietRhythm({ ...maya, rhythmBasis: 'service', rhythmInterval: 42 }, NOW)).toBe(
      'haircut is usually rebooked every 6 weeks, now 8',
    );
    expect(quietLines({ ...maya, rhythmFrom: null, rhythmTo: null }, 2, NOW).first).toBe(
      'Asks Maya first: the longest overdue.',
    );
  });
});

describe('QuietCard', () => {
  it('shows the title, the first-asked line and Send all, and its rows decide one by one', async () => {
    const onSendAll = vi.fn();
    const first = row();
    const { container } = render(
      <QuietCard first={maya} regulars={2} pending={2} now={NOW} onSendAll={onSendAll}>
        <ReplanItem>
          <QuietRow {...first} />
        </ReplanItem>
        <ReplanItem>
          <QuietRow {...row({ after: { ...maya, clientName: 'Sam', time: '15:30' } })} />
        </ReplanItem>
      </QuietCard>,
    );
    expect(
      screen.getByRole('heading', {
        name: 'Thursday, Dec 10 looks 40% full (usually 75%). Offer times to 2 due regulars?',
      }),
    ).toBeTruthy();
    expect(screen.getByTestId('quiet-first').textContent).toBe(
      'Asks Maya first: usually every 5 to 6 weeks, now 8.',
    );
    expect(screen.getByText(/Nothing goes until you tap/)).toBeTruthy();
    // Each row's rhythm is under its Why?, not on the card (S87.2, AC-X-283).
    expect(screen.getAllByText(/usually every/)).toHaveLength(1);
    expect(screen.getAllByTestId('quiet-who').map((el) => el.textContent)).toEqual([
      'Maya · Haircut',
      'Sam · Haircut',
    ]);
    expect(screen.getAllByText('Thu, Dec 10 · 2:00 pm with Jess')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Send all 2' }));
    expect(onSendAll).toHaveBeenCalledOnce();
    const [send] = screen.getAllByRole('button', { name: 'Send' });
    if (send === undefined) throw new Error('no Send');
    await userEvent.click(send);
    expect(first.onApprove).toHaveBeenCalledOnce();
    const { violations } = await axe.run(container);
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  it('offers no Send all for one waiting row, and a sent row shows Undo', () => {
    render(
      <QuietCard first={maya} regulars={2} pending={1} now={NOW} onSendAll={vi.fn()}>
        <ReplanItem>
          <QuietRow
            {...row({
              status: 'done',
              canDecide: false,
              canUndo: true,
              undoUntil: '2026-11-30T12:05:00.000Z',
            })}
          />
        </ReplanItem>
      </QuietCard>,
    );
    expect(screen.queryByRole('button', { name: /Send all/ })).toBeNull();
    expect(screen.getByText(/Each gets one open time by email/)).toBeTruthy();
    expect(screen.getByText('Sent')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  });
});
