'use client';

import type { AiActionView, AiProposalView, ToolCard } from '@pepper/contracts';
import { buttonStyle, cx, QuietCard, ReplanCard } from '@pepper/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { ROUTES } from '../../../lib/account';
import { groupsOf } from '../../../lib/replan';
import { LiveChangeCard, type ApproveOutcome } from './live-change';

/** How many of the latest receipts Home shows. */
const SHOWN = 5;

/**
 * Pepper's work on Home's feed (S26; S35 makes Home the feed): "Needs your OK" (proposals
 * waiting for the member) or "Done for you" (receipts with Undo and Why?), one section each,
 * with an empty state that says what will appear. Staff see their own, including what a lead
 * approved for them (S23 log). Each card reads its live state and approves exactly what it
 * shows. On the kit (S41): flat sections; a proposal's card is raised, a receipt's is flat.
 */
export function AiActivity({
  section,
  proposals,
  actions,
  timeZone,
}: {
  section: 'needs' | 'done';
  proposals: AiProposalView[];
  actions: AiActionView[];
  timeZone: string;
}) {
  const router = useRouter();
  const headingId = useId();
  const toChat = () => {
    router.push(ROUTES.chat);
  };
  if (section === 'needs') {
    return (
      <section aria-labelledby={headingId} className="flex flex-col gap-3">
        <h2 id={headingId} className="m-0 type-heading">
          Needs your OK
        </h2>
        {proposals.length === 0 ? (
          <EmptyState
            title="Nothing waiting."
            text="When I need your OK before I change something or message a client, it shows here."
          />
        ) : (
          groupsOf(proposals).map((group) =>
            group.kind === 'replan' ? (
              <ReplanGroup
                key={group.key}
                staffName={group.staffName}
                proposals={group.proposals}
                timeZone={timeZone}
                onPickSlot={toChat}
              />
            ) : group.kind === 'quiet' ? (
              <QuietGroup
                key={group.key}
                proposals={group.proposals}
                timeZone={timeZone}
                onPickSlot={toChat}
              />
            ) : (
              <LiveChangeCard
                key={group.proposal.id}
                card={snapshotOfProposal(group.proposal)}
                timeZone={timeZone}
                onPickSlot={toChat}
              />
            ),
          )
        )}
      </section>
    );
  }
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="m-0 type-heading">
        Done for you
      </h2>
      {actions.length === 0 ? (
        <EmptyState
          title="Nothing done yet."
          text="What I do for you, like bookings and to-dos, lands here with an Undo."
        />
      ) : (
        actions
          .slice(0, SHOWN)
          .map((action) => (
            <LiveChangeCard
              key={action.id}
              card={snapshotOfAction(action)}
              timeZone={timeZone}
              onPickSlot={toChat}
            />
          ))
      )}
      <Link
        href={ROUTES.autonomy}
        className={cx(buttonStyle({ variant: 'quiet', size: 'sm' }), '-ml-4 self-start')}
      >
        Change what I do on my own
      </Link>
    </section>
  );
}

/**
 * A card of live rows approved together (S83, S85): each row registers how to approve it
 * exactly as shown, and "approve all" approves each waiting row in order, stopping at the
 * first that isn't done.
 */
function useRowsApproval(proposals: AiProposalView[]) {
  const approvers = useRef(new Map<string, () => Promise<ApproveOutcome>>());
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(
    () => new Set(proposals.filter((p) => p.canDecide).map((p) => p.id)),
  );
  const [busy, setBusy] = useState(false);
  const registers = useRef(
    new Map<string, (approve: (() => Promise<ApproveOutcome>) | null) => void>(),
  );
  const registerFor = (id: string) => {
    let register = registers.current.get(id);
    if (register === undefined) {
      register = (approve) => {
        if (approve === null) approvers.current.delete(id);
        else approvers.current.set(id, approve);
        setWaiting((now) => {
          if (now.has(id) === (approve !== null)) return now;
          const next = new Set(now);
          if (approve === null) next.delete(id);
          else next.add(id);
          return next;
        });
      };
      registers.current.set(id, register);
    }
    return register;
  };

  async function approveAll(): Promise<void> {
    setBusy(true);
    for (const proposal of proposals) {
      const approve = approvers.current.get(proposal.id);
      if (approve === undefined) continue;
      if ((await approve()) !== 'executed') break;
    }
    setBusy(false);
  }

  return { pending: waiting.size, busy, approveAll, registerFor };
}

/**
 * A time off's re-plan (S83, AC-X-258): one card, a live row per visit with its own Approve and
 * Undo, and "Approve all" approving each waiting row exactly as shown, in order, stopping at the
 * first that isn't done.
 */
function ReplanGroup({
  staffName,
  proposals,
  timeZone,
  onPickSlot,
}: {
  staffName: string;
  proposals: AiProposalView[];
  timeZone: string;
  onPickSlot: () => void;
}) {
  const rows = useRowsApproval(proposals);
  return (
    <ReplanCard
      staffName={staffName}
      visits={proposals.length}
      pending={rows.pending}
      busy={rows.busy}
      onApproveAll={() => void rows.approveAll()}
    >
      {proposals.map((proposal) => (
        <LiveChangeCard
          key={proposal.id}
          variant="replan"
          card={snapshotOfProposal(proposal)}
          timeZone={timeZone}
          onPickSlot={onPickSlot}
          register={rows.registerFor(proposal.id)}
        />
      ))}
    </ReplanCard>
  );
}

/**
 * A quiet day's nudges (S85, AC-X-267): one card naming the day and who it asks first, a live
 * row per regular with its email, Send, Not this and Undo, and "Send all" sending each waiting
 * row exactly as shown, in order, stopping at the first that isn't sent.
 */
function QuietGroup({
  proposals,
  timeZone,
  onPickSlot,
}: {
  proposals: AiProposalView[];
  timeZone: string;
  onPickSlot: () => void;
}) {
  const rows = useRowsApproval(proposals);
  // Read once: "now 8" weeks on the card doesn't need to tick.
  const [now] = useState(() => Date.now());
  return (
    <QuietCard
      first={proposals[0]?.after ?? null}
      regulars={proposals.length}
      pending={rows.pending}
      now={now}
      busy={rows.busy}
      onSendAll={() => void rows.approveAll()}
    >
      {proposals.map((proposal) => (
        <LiveChangeCard
          key={proposal.id}
          variant="quiet"
          card={snapshotOfProposal(proposal)}
          timeZone={timeZone}
          onPickSlot={onPickSlot}
          register={rows.registerFor(proposal.id)}
        />
      ))}
    </QuietCard>
  );
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <p className="m-0 rounded-lg bg-surface-2 px-5 py-4 type-body text-ink-2">
      <strong className="text-ink">{title}</strong> {text}
    </p>
  );
}

export function snapshotOfProposal(
  proposal: AiProposalView,
): Extract<ToolCard, { kind: 'change' }> {
  return {
    kind: 'change',
    tool: proposal.tool,
    action: proposal.action,
    state: 'proposed',
    proposalId: proposal.id,
    fingerprint: proposal.fingerprint,
    executionId: null,
    undoUntil: null,
    before: proposal.before,
    after: proposal.after,
    emails: proposal.emails,
    summary: proposal.summary,
  };
}

function snapshotOfAction(action: AiActionView): Extract<ToolCard, { kind: 'change' }> {
  return {
    kind: 'change',
    tool: action.tool,
    action: action.action,
    state: 'done',
    proposalId: action.proposalId,
    fingerprint: null,
    executionId: action.id,
    undoUntil: action.undoUntil,
    before: action.before,
    after: action.after,
    emails: action.emails.map(({ template, clientId }) => ({ template, clientId })),
    ...(action.summary !== null && { summary: action.summary }),
  };
}
