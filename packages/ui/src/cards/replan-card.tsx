import type { ChangeSide } from '@pepper/contracts';
import { useId, type ReactNode } from 'react';
import { cx } from '../class-names.js';
import { Button } from '../kit/button.js';
import { StatusPill, type ChangeCardProps, type ChangeStatus } from './change-card.js';
import { formatDate, formatTime, undoLine } from './labels.js';

// The day re-planner's card (S83, ADR-0075; AC-X-258, AC-X-259): a staff member's time off over
// booked visits, as one raised card with a row per visit. Each row names the client, the service
// and both times in full (they wrap at 375 px, never cut off), and has its own Approve, "Not
// this" and, once done, Undo. "Approve all" approves each row exactly as shown, in order.

const text = (side: ChangeSide | null, key: string): string | null => {
  const value = side?.[key];
  return typeof value === 'string' && value !== '' ? value : null;
};

const at = (side: ChangeSide | null): string | null => {
  const date = text(side, 'date');
  const time = text(side, 'time');
  return date === null || time === null ? null : `${formatDate(date)} · ${formatTime(time)}`;
};

/** A row's three lines: who and what, the visit as booked, and what the re-plan does. */
export function replanLines(
  before: ChangeSide | null,
  after: ChangeSide | null,
): { who: string; was: string; then: string } {
  const kind = text(after, 'replanKind');
  // An ask leaves the visit where it is: the after side names it.
  const visit = kind === 'ask' ? after : before;
  const client = text(visit, 'clientName') ?? 'A client';
  const service = text(visit, 'serviceName');
  const staff = text(visit, 'staffName');
  const was = [at(visit), staff === null ? null : `with ${staff}`].filter(Boolean).join(' ');
  const newStaff = text(after, 'staffName');
  const then =
    kind === 'ask'
      ? 'Ask them by email for a new time'
      : kind === 'colleague'
        ? `Same time with ${newStaff ?? 'a colleague'}`
        : `Move to ${at(after) ?? 'a new time'}${newStaff === null ? '' : ` with ${newStaff}`}`;
  return { who: service === null ? client : `${client} · ${service}`, was, then };
}

const DONE_WORDS: Partial<Record<ChangeStatus, string>> = {
  undone: 'Undone',
  expired: 'Expired',
  rejected: 'Left as it is',
  superseded: 'Out of date',
  refused: 'Not done',
};

/**
 * One visit of a re-plan, kept live by its caller (the same props as a change card); the caller
 * puts it in a `ReplanItem`.
 */
export function ReplanRow(props: ChangeCardProps) {
  const { before, after, status, busy = false, notice = null } = props;
  const lines = replanLines(before, after);
  const ask = text(after, 'replanKind') === 'ask';
  const decide = status === 'proposed' && props.canDecide;
  const undoText =
    status === 'done' && props.canUndo
      ? undoLine(props.undoUntil, props.timeZone, props.now)
      : null;
  const settled = DONE_WORDS[status];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        {/* Wraps, never truncates (AC-X-259): a long name or service takes a second line. */}
        <p className="m-0 min-w-0 type-subheading break-words text-ink" data-testid="replan-who">
          {lines.who}
        </p>
        {status === 'proposed' ? null : status === 'done' ? (
          <StatusPill label="Done" tone="ok" />
        ) : (
          <StatusPill label={settled ?? 'Not done'} tone="plain" />
        )}
      </div>
      <p className="m-0 type-body break-words text-ink-2 tabular-nums">
        <span className="sr-only">Booked </span>
        {lines.was}
      </p>
      <p className="m-0 type-body break-words font-semibold text-ink tabular-nums">
        <span aria-hidden="true">→ </span>
        {lines.then}
      </p>
      {undoText === null ? null : <p className="m-0 type-caption text-ink-2">{undoText}</p>}
      <p role="status" className="m-0 type-label text-ink empty:hidden">
        {notice}
      </p>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {decide ? (
          <>
            <Button icon="check" busy={busy} onClick={props.onApprove}>
              {ask ? 'Send' : 'Move'}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={props.onReject}>
              Not this
            </Button>
          </>
        ) : null}
        {undoText === null ? null : (
          <Button variant="secondary" icon="undo" disabled={busy} onClick={props.onUndo}>
            Undo
          </Button>
        )}
        {props.onWhy === undefined ? null : (
          <Button variant="quiet" onClick={props.onWhy}>
            Why?
          </Button>
        )}
      </div>
    </div>
  );
}

/** A row's place in the card's list. */
export function ReplanItem({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <li className={cx('flex flex-col gap-3 py-4 first:pt-0 last:pb-0', className)}>{children}</li>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`;

/**
 * The card around a time off's rows: raised while any row waits. `pending` rows can be approved
 * together; the rows are its children (`ReplanItem`s, each kept live by the app).
 */
export function ReplanCard({
  staffName,
  visits,
  pending,
  busy = false,
  onApproveAll,
  children,
}: {
  staffName: string;
  visits: number;
  pending: number;
  busy?: boolean;
  onApproveAll?: () => void;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <article
      aria-labelledby={headingId}
      data-testid="replan-card"
      className={cx(
        'flex max-w-[34rem] flex-col gap-3 rounded-lg bg-surface p-5',
        pending > 0 ? 'shadow-raised' : 'border border-line',
      )}
    >
      <div className="flex flex-col gap-1">
        <h3 id={headingId} className="m-0 type-subheading break-words text-ink">
          {staffName} is off: {plural(visits, 'visit')} to re-plan
        </h3>
        {/* S87.2 (AC-X-283): the consequence; each move's rules are under its Why?. */}
        <p className="m-0 type-body text-ink-2">No client hears anything until you tap.</p>
      </div>
      {pending > 1 && onApproveAll !== undefined ? (
        <div>
          <Button icon="check" busy={busy} onClick={onApproveAll}>
            Approve all {pending}
          </Button>
        </div>
      ) : null}
      <ul className="m-0 flex list-none flex-col divide-y divide-line border-t border-line p-0 pt-4">
        {children}
      </ul>
    </article>
  );
}
