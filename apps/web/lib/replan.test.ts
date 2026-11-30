import type { AiProposalView } from '@pepper/contracts';
import { describe, expect, it } from 'vitest';
import { groupsOf, quietDaysOf, timeOffAddedText, withoutQuietGaps } from './replan';

// Home's re-plan grouping and the time-off editor's words (S83, AC-X-258, AC-X-259).

function proposal(
  id: string,
  tool: string,
  before: Record<string, string> | null,
  after: Record<string, string>,
  createdAt = '2026-11-30T12:00:00.000Z',
): AiProposalView {
  return { id, tool, before, after, createdAt } as unknown as AiProposalView;
}

const visit = (time: string, staffName = 'Jess') => ({
  clientName: 'Maria L.',
  serviceName: 'Cut',
  staffName,
  date: '2026-11-02',
  time,
});

describe('groupsOf', () => {
  it('puts one time off’s re-plans in one card, in booked order, where its first came', () => {
    const groups = groupsOf([
      proposal('a', 'send_rebooking_nudge', null, {}),
      proposal('b', 'replan_visit', visit('14:00'), { replanTimeOffId: 't1', replanKind: 'later' }),
      proposal('c', 'move_booking', visit('09:00'), visit('10:00')),
      proposal('d', 'replan_visit', null, {
        ...visit('10:00'),
        replanTimeOffId: 't1',
        replanKind: 'ask',
      }),
      proposal('e', 'replan_visit', visit('11:00', 'Marco'), {
        replanTimeOffId: 't2',
        replanKind: 'colleague',
      }),
    ]);
    expect(
      groups.map((g) =>
        g.kind === 'one' ? g.proposal.id : g.proposals.map((p) => p.id).join('+'),
      ),
    ).toEqual(['a', 'd+b', 'c', 'e']);
    const first = groups[1];
    expect(first?.kind === 'replan' ? first.staffName : null).toBe('Jess');
  });

  it('leaves a re-plan without its time off as its own card', () => {
    expect(groupsOf([proposal('x', 'replan_visit', visit('10:00'), {})])[0]?.kind).toBe('one');
  });
});

describe('quiet days (S85, AC-X-267)', () => {
  const nudge = (id: string, day: string, createdAt: string) =>
    proposal(id, 'send_rebooking_nudge', null, { quietDay: day }, createdAt);

  it('puts a quiet day’s nudges in one card, first asked first, where its first came', () => {
    const groups = groupsOf([
      nudge('b', '2026-12-10', '2026-11-30T12:00:02.000Z'),
      proposal('m', 'send_rebooking_nudge', null, {}),
      nudge('a', '2026-12-10', '2026-11-30T12:00:01.000Z'),
      nudge('c', '2026-12-03', '2026-11-30T12:00:03.000Z'),
    ]);
    expect(
      groups.map((g) =>
        g.kind === 'one' ? g.proposal.id : `${g.kind}:${g.proposals.map((p) => p.id).join('+')}`,
      ),
    ).toEqual(['quiet:a+b', 'm', 'quiet:c']);
    expect(
      quietDaysOf(groups.flatMap((g) => (g.kind === 'one' ? [g.proposal] : g.proposals))),
    ).toEqual(['2026-12-03', '2026-12-10']);
  });

  it('only groups rebooking nudges by their quiet day', () => {
    expect(
      groupsOf([proposal('x', 'move_booking', null, { quietDay: '2026-12-10' })])[0]?.kind,
    ).toBe('one');
  });

  it('leaves a quiet day out of the open-time suggestions, and nothing else', () => {
    const items = [
      { id: '1', kind: 'schedule_gaps' as const, day: '2026-12-03' },
      { id: '2', kind: 'schedule_gaps' as const, day: '2026-12-04' },
      { id: '3', kind: 'rebooking_due' as const, day: '2026-12-03' },
    ];
    expect(withoutQuietGaps(items, ['2026-12-03']).map((item) => item.id)).toEqual(['2', '3']);
  });
});

describe('timeOffAddedText', () => {
  it('says nothing about visits when none are booked', () => {
    expect(timeOffAddedText({ visitsBooked: 0, replanned: 0 }, true)).toBe(
      'Added. Those times can no longer be booked.',
    );
  });

  it('says where the moves wait', () => {
    expect(timeOffAddedText({ visitsBooked: 2, replanned: 2 }, true)).toBe(
      'Added. 2 visits are booked then: I suggested a move for each on Home.',
    );
    expect(timeOffAddedText({ visitsBooked: 1, replanned: 1 }, false)).toBe(
      'Added. 1 visit is booked then: the owner gets a suggested move for it on Home.',
    );
  });

  it('says which are left for the calendar', () => {
    expect(timeOffAddedText({ visitsBooked: 3, replanned: 2 }, true)).toBe(
      'Added. 3 visits are booked then: I suggested moves for 2 on Home; move the other one from the calendar.',
    );
    expect(timeOffAddedText({ visitsBooked: 4, replanned: 0 }, true)).toBe(
      'Added. 4 visits are still booked then: move them from the calendar.',
    );
  });
});
