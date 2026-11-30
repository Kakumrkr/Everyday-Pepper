import type { AiProposalView, FeedItem } from '@pepper/contracts';

// Home's day re-plan card (S83, ADR-0075; AC-X-258, AC-X-259): how a time off's re-plan
// proposals group into one card, and what the time-off editor says once it is saved. A quiet
// day's nudges group the same way (S85, ADR-0077).

export type ProposalGroup =
  | { kind: 'one'; proposal: AiProposalView }
  | { kind: 'replan'; key: string; staffName: string; proposals: AiProposalView[] }
  /** A quiet day's nudges (S85, ADR-0077; AC-X-267): rows most slipping first, as proposed. */
  | { kind: 'quiet'; key: string; day: string; proposals: AiProposalView[] };

const textOf = (side: AiProposalView['after'], key: string): string | null => {
  const value = side?.[key];
  return typeof value === 'string' ? value : null;
};

/** Where a re-plan's visit was booked, for the rows' order. */
const bookedAt = (p: AiProposalView) => {
  const visit = textOf(p.after, 'replanKind') === 'ask' ? p.after : p.before;
  return `${textOf(visit, 'date') ?? ''} ${textOf(visit, 'time') ?? ''}`;
};

/**
 * The proposals as Home shows them: a time off's re-plan cards (S83) as one card, in the place
 * of its first, with its visits in booked order; every other proposal its own card.
 */
export function groupsOf(proposals: readonly AiProposalView[]): ProposalGroup[] {
  const groups: ProposalGroup[] = [];
  const replans = new Map<string, Extract<ProposalGroup, { kind: 'replan' }>>();
  const quiet = new Map<string, Extract<ProposalGroup, { kind: 'quiet' }>>();
  for (const proposal of proposals) {
    const day = quietDayOf(proposal);
    if (day !== null) {
      const found = quiet.get(day);
      if (found !== undefined) {
        found.proposals.push(proposal);
      } else {
        const group = { kind: 'quiet' as const, key: `quiet-${day}`, day, proposals: [proposal] };
        quiet.set(day, group);
        groups.push(group);
      }
      continue;
    }
    const timeOffId =
      proposal.tool === 'replan_visit' ? textOf(proposal.after, 'replanTimeOffId') : null;
    if (timeOffId === null) {
      groups.push({ kind: 'one', proposal });
      continue;
    }
    const found = replans.get(timeOffId);
    if (found !== undefined) {
      found.proposals.push(proposal);
      continue;
    }
    const visit = textOf(proposal.after, 'replanKind') === 'ask' ? proposal.after : proposal.before;
    const group = {
      kind: 'replan' as const,
      key: `replan-${timeOffId}`,
      staffName: textOf(visit, 'staffName') ?? 'A team member',
      proposals: [proposal],
    };
    replans.set(timeOffId, group);
    groups.push(group);
  }
  for (const group of replans.values()) {
    group.proposals.sort((a, b) => bookedAt(a).localeCompare(bookedAt(b)));
  }
  // Proposed most slipping first (ADR-0076): the oldest proposal is the first asked.
  for (const group of quiet.values()) {
    group.proposals.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  return groups;
}

/** The quiet day a rebooking nudge belongs to (S85), else `null`. */
export function quietDayOf(proposal: AiProposalView): string | null {
  return proposal.tool === 'send_rebooking_nudge' ? textOf(proposal.after, 'quietDay') : null;
}

/** The feed without the open time of a day that has a quiet-day card (D-5, AC-X-267). */
export function withoutQuietGaps<T extends Pick<FeedItem, 'kind' | 'day'>>(
  items: readonly T[],
  quietDays: readonly string[],
): T[] {
  const days = new Set(quietDays);
  return items.filter((item) => item.kind !== 'schedule_gaps' || !days.has(item.day));
}

/** The days that have a quiet-day card waiting: the open-week card leaves them out (D-5). */
export function quietDaysOf(proposals: readonly AiProposalView[]): string[] {
  return [...new Set(proposals.flatMap((p) => quietDayOf(p) ?? []))].sort();
}

const visitsWord = (n: number) => `${String(n)} ${n === 1 ? 'visit is' : 'visits are'}`;

/**
 * What the editor says once time off is saved (AC-X-259): whether visits are booked in it, and
 * where their moves wait. `leads`: the viewer approves them on Home (owners and managers).
 */
export function timeOffAddedText(
  answer: { visitsBooked: number; replanned: number },
  leads: boolean,
): string {
  const { visitsBooked, replanned } = answer;
  if (visitsBooked === 0) return 'Added. Those times can no longer be booked.';
  const left = visitsBooked - replanned;
  const each = visitsBooked === 1 ? 'it' : 'each';
  if (replanned === 0) {
    return `Added. ${visitsWord(visitsBooked)} still booked then: move ${visitsBooked === 1 ? 'it' : 'them'} from the calendar.`;
  }
  const suggested =
    left === 0
      ? leads
        ? `I suggested a move for ${each} on Home`
        : `the owner gets a suggested move for ${each} on Home`
      : leads
        ? `I suggested moves for ${String(replanned)} on Home`
        : `the owner gets suggested moves for ${String(replanned)} on Home`;
  const rest =
    left === 0 ? '' : `; move the other ${left === 1 ? 'one' : String(left)} from the calendar`;
  return `Added. ${visitsWord(visitsBooked)} booked then: ${suggested}${rest}.`;
}
