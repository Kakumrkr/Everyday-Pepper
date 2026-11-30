// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChangeCardProps } from './change-card.js';
import { ReplanCard, ReplanItem, ReplanRow, replanLines } from './replan-card.js';

// The day re-planner's card (S83, AC-X-258, AC-X-259).

afterEach(cleanup);

const TZ = 'America/New_York';
const NOW = Date.parse('2026-11-02T12:00:00.000Z');
const CLIENT = '0199f4b2-7c1e-7a00-8000-0000000000c1';

const visit = {
  clientId: CLIENT,
  clientName: 'Maria L.',
  serviceName: 'Haircut',
  staffName: 'Jess',
  date: '2026-11-02',
  time: '10:00',
  endTime: '11:00',
};

function row(overrides: Partial<ChangeCardProps> = {}): ChangeCardProps {
  return {
    action: 'booking.move',
    status: 'proposed',
    summary: null,
    before: visit,
    after: { ...visit, staffName: 'Marco', replanKind: 'colleague', replanTimeOffId: 'x' },
    emails: [{ template: 'rescheduled', clientId: CLIENT }],
    undoUntil: null,
    canDecide: true,
    canUndo: false,
    timeZone: TZ,
    now: NOW,
    ...overrides,
  };
}

describe('replanLines', () => {
  it('says the same time with a colleague', () => {
    expect(replanLines(row().before, row().after)).toEqual({
      who: 'Maria L. · Haircut',
      was: 'Mon, Nov 2 · 10:00 am with Jess',
      then: 'Same time with Marco',
    });
  });

  it('says the new time with the same staff member', () => {
    const after = { ...visit, date: '2026-11-03', time: '09:00', replanKind: 'later' };
    expect(replanLines(visit, after).then).toBe('Move to Tue, Nov 3 · 9:00 am with Jess');
  });

  it('reads an ask from its after side, the visit left where it is', () => {
    const after = {
      clientName: 'Sara K.',
      serviceName: 'Colour',
      staffName: 'Jess',
      date: '2026-11-02',
      time: '14:00',
      replanKind: 'ask',
    };
    expect(replanLines(null, after)).toEqual({
      who: 'Sara K. · Colour',
      was: 'Mon, Nov 2 · 2:00 pm with Jess',
      then: 'Ask them by email for a new time',
    });
  });
});

describe('ReplanRow', () => {
  it('names the client and the service in full, never cut off', () => {
    const long = {
      ...visit,
      clientName: 'Alexandria Montgomery-Fitzgerald',
      serviceName: 'Balayage with gloss and a long blow-dry finish',
    };
    render(
      <ReplanRow
        {...row({
          before: long,
          after: { ...long, staffName: 'Marco', replanKind: 'colleague' },
        })}
      />,
    );
    const who = screen.getByTestId('replan-who');
    expect(who.textContent).toBe(
      'Alexandria Montgomery-Fitzgerald · Balayage with gloss and a long blow-dry finish',
    );
    expect(who.className).not.toMatch(/truncate|line-clamp|text-ellipsis/u);
    expect(who.className).toMatch(/break-words/u);
  });

  it('approves or turns down one visit', async () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();
    render(<ReplanRow {...row({ onApprove, onReject })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Move' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not this' }));
    expect(onApprove).toHaveBeenCalledOnce();
    expect(onReject).toHaveBeenCalledOnce();
  });

  it('offers Send for an ask', () => {
    render(
      <ReplanRow
        {...row({
          action: 'message.client',
          before: null,
          after: { ...visit, replanKind: 'ask' },
        })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('offers its own Undo once done', async () => {
    const onUndo = vi.fn();
    render(
      <ReplanRow
        {...row({
          status: 'done',
          canDecide: false,
          canUndo: true,
          undoUntil: new Date(NOW + 60_000).toISOString(),
          onUndo,
        })}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Move' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(screen.getByText('Done')).toBeTruthy();
  });

  it('shows no buttons to a viewer who can’t decide', () => {
    render(<ReplanRow {...row({ canDecide: false })} />);
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});

describe('ReplanCard', () => {
  it('approves all waiting rows from one button, and only when two or more wait', async () => {
    const onApproveAll = vi.fn();
    const { rerender } = render(
      <ReplanCard staffName="Jess" visits={3} pending={2} onApproveAll={onApproveAll}>
        <ReplanItem>
          <ReplanRow {...row()} />
        </ReplanItem>
      </ReplanCard>,
    );
    const card = screen.getByRole('article', { name: 'Jess is off: 3 visits to re-plan' });
    await userEvent.click(within(card).getByRole('button', { name: 'Approve all 2' }));
    expect(onApproveAll).toHaveBeenCalledOnce();
    rerender(
      <ReplanCard staffName="Jess" visits={1} pending={1} onApproveAll={onApproveAll}>
        <ReplanItem>
          <ReplanRow {...row()} />
        </ReplanItem>
      </ReplanCard>,
    );
    expect(screen.getByRole('article', { name: 'Jess is off: 1 visit to re-plan' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Approve all/u })).toBeNull();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <ReplanCard staffName="Jess" visits={2} pending={2} onApproveAll={() => undefined}>
        <ReplanItem>
          <ReplanRow {...row()} />
        </ReplanItem>
        <ReplanItem>
          <ReplanRow
            {...row({
              action: 'message.client',
              before: null,
              after: { ...visit, replanKind: 'ask' },
            })}
          />
        </ReplanItem>
      </ReplanCard>,
    );
    const results = await axe.run(container);
    expect(results.violations).toEqual([]);
  });
});
