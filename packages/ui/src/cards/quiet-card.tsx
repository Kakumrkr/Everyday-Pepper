import type { ChangeSide } from '@pepper/contracts';
import { useId, type ReactNode } from 'react';
import { Button } from '../kit/button.js';
import { StatusPill, type ChangeCardProps, type ChangeStatus } from './change-card.js';
import { formatDate, formatTime, undoLine, usualRange } from './labels.js';

// The quiet-week card (S85, ADR-0077; AC-X-267, AC-X-268): a quiet day ahead as one raised card,
// a row per due regular with the time it offers them and its own Send, Not this and Undo, and
// "Send all n" sending each row exactly as shown, in order. Under the title, one line names who
// it asks first and why (the S84 rhythm line), wrapping at 375 px, never cut off.

const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const text = (side: ChangeSide | null, key: string): string | null => {
  const value = side?.[key];
  return typeof value === 'string' && value !== '' ? value : null;
};
const number = (side: ChangeSide | null, key: string): number | null => {
  const value = side?.[key];
  return typeof value === 'number' ? value : null;
};

/** `YYYY-MM-DD` as its weekday ("Thursday") and the date ("Dec 10"). */
function dayWords(day: string): { weekday: string; date: string } {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()] ?? '';
  return { weekday, date: `${MONTHS[month - 1] ?? ''} ${String(date)}` };
}

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`;

/**
 * Why a regular is asked, in the S84 words ("usually every 5 to 6 weeks, now 8"; two visits:
 * "haircut is usually rebooked every 6 weeks, now 8"), from a quiet nudge's side; `null` for a
 * regular with no range (an item from before S84).
 */
export function quietRhythm(after: ChangeSide | null, now: number): string | null {
  const lastVisitAt = text(after, 'lastVisitAt');
  const from = number(after, 'rhythmFrom');
  const to = number(after, 'rhythmTo');
  if (lastVisitAt === null || from === null || to === null) return null;
  const days = Math.max(0, (now - Date.parse(lastVisitAt)) / DAY_MS);
  if (text(after, 'rhythmBasis') === 'service') {
    const interval = number(after, 'rhythmInterval') ?? from;
    const { words, inUnit } = usualRange(interval, interval);
    const service = (text(after, 'serviceName') ?? 'This service').toLowerCase();
    return `${service} is usually rebooked every ${words}, now ${String(inUnit(days))}`;
  }
  const { words, inUnit } = usualRange(from, to);
  return `usually every ${words}, now ${String(inUnit(days))}`;
}

/** The card's words, from its first row (the most slipping regular) and how many rows it has. */
export function quietLines(
  first: ChangeSide | null,
  regulars: number,
  now: number,
): { title: string; usual: string | null; first: string } {
  const day = text(first, 'quietDay') ?? '';
  const { weekday, date } = dayWords(day);
  const forecast = number(first, 'quietForecast');
  const booked = number(first, 'quietBooked') ?? 0;
  const usual = number(first, 'quietUsual');
  const state =
    forecast === null ? `is ${String(booked)}% booked` : `looks ${String(forecast)}% full`;
  const name = text(first, 'clientName') ?? 'the most overdue regular';
  const why = quietRhythm(first, now);
  const asks = `Asks ${name} first`;
  return {
    title: `${weekday}, ${date} ${state}. Offer ${weekday} times to ${plural(regulars, 'due regular')}?`,
    usual: usual === null ? null : `${weekday}s usually end up ${String(usual)}% full.`,
    first: why === null ? `${asks}: the longest overdue.` : `${asks}: ${why}.`,
  };
}

const DONE_WORDS: Partial<Record<ChangeStatus, string>> = {
  undone: 'Undone',
  expired: 'Expired',
  rejected: 'Not asked',
  superseded: 'Out of date',
  refused: 'Not sent',
};

/** One regular of a quiet day, kept live by its caller; the caller puts it in a `ReplanItem`. */
export function QuietRow(props: ChangeCardProps) {
  const { after, status, busy = false, notice = null } = props;
  const client = text(after, 'clientName') ?? 'A client';
  const service = text(after, 'serviceName');
  const staff = text(after, 'staffName');
  const date = text(after, 'date');
  const time = text(after, 'time');
  const when = date === null || time === null ? null : `${formatDate(date)} · ${formatTime(time)}`;
  const offer = [when, staff === null ? null : `with ${staff}`].filter(Boolean).join(' ');
  const why = quietRhythm(after, props.now);
  const decide = status === 'proposed' && props.canDecide;
  const undoText =
    status === 'done' && props.canUndo
      ? undoLine(props.undoUntil, props.timeZone, props.now)
      : null;
  const settled = DONE_WORDS[status];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <p className="m-0 min-w-0 type-subheading break-words text-ink" data-testid="quiet-who">
          {service === null ? client : `${client} · ${service}`}
        </p>
        {status === 'proposed' ? null : status === 'done' ? (
          <StatusPill label="Sent" tone="ok" />
        ) : (
          <StatusPill label={settled ?? 'Not sent'} tone="plain" />
        )}
      </div>
      <p className="m-0 type-body break-words font-semibold text-ink tabular-nums">
        <span className="sr-only">Offers </span>
        {offer}
      </p>
      {why === null ? null : (
        <p className="m-0 type-caption break-words text-ink-2">
          {why.charAt(0).toUpperCase() + why.slice(1)}.
        </p>
      )}
      {undoText === null ? null : <p className="m-0 type-caption text-ink-2">{undoText}</p>}
      <p role="status" className="m-0 type-label text-ink empty:hidden">
        {notice}
      </p>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {decide ? (
          <>
            <Button icon="check" busy={busy} onClick={props.onApprove}>
              Send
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

/**
 * The card around a quiet day's rows: raised while any row waits. `first` is the first row's
 * side (the most slipping regular); the rows are its children (`ReplanItem`s, kept live).
 */
export function QuietCard({
  first,
  regulars,
  pending,
  now,
  busy = false,
  onSendAll,
  children,
}: {
  first: ChangeSide | null;
  regulars: number;
  pending: number;
  now: number;
  busy?: boolean;
  onSendAll?: () => void;
  children: ReactNode;
}) {
  const headingId = useId();
  const lines = quietLines(first, regulars, now);
  return (
    <article
      aria-labelledby={headingId}
      data-testid="quiet-card"
      className={
        pending > 0
          ? 'flex max-w-[34rem] flex-col gap-3 rounded-lg bg-surface p-5 shadow-raised'
          : 'flex max-w-[34rem] flex-col gap-3 rounded-lg border border-line bg-surface p-5'
      }
    >
      <div className="flex flex-col gap-1">
        <h3 id={headingId} className="m-0 type-subheading break-words text-ink">
          {lines.title}
        </h3>
        {/* The top-up (AC-X-268): who is asked first and why, wrapping, never cut off. */}
        <p className="m-0 type-body break-words text-ink" data-testid="quiet-first">
          {lines.first}
        </p>
        <p className="m-0 type-body text-ink-2">
          {lines.usual === null ? '' : `${lines.usual} `}
          {regulars === 1 ? 'They get' : 'Each gets'} an email with one open time. Nothing is sent
          until you tap.
        </p>
      </div>
      {pending > 1 && onSendAll !== undefined ? (
        <div>
          <Button icon="check" busy={busy} onClick={onSendAll}>
            Send all {pending}
          </Button>
        </div>
      ) : null}
      <ul className="m-0 flex list-none flex-col divide-y divide-line border-t border-line p-0 pt-4">
        {children}
      </ul>
    </article>
  );
}
