'use client';

import { DRAFT_LIMITS, wordCount } from '@pepper/contracts';
import { useId, useState } from 'react';
import { cx } from '../class-names.js';
import { buttonStyle } from '../kit/button.js';
import { fieldStyle } from '../kit/fields.js';

export interface DraftWords {
  subject: string;
  body: string;
}

export interface DraftEditorProps {
  draft: DraftWords;
  /** The viewer may decide the proposal now, so they may also change its words. */
  canEdit: boolean;
  /** Saves new words: `null` when it worked (the card then shows the new proposal), else why not. */
  onSave: (words: DraftWords) => Promise<string | null>;
  /**
   * Fixed words (a review request's, ADR-0059) wait behind "See the email" (S87.2, AC-X-283);
   * a model's words (a rebooking note) are always shown, so the owner reads what they approve.
   */
  folded?: boolean;
  /** What the business adds below the words; a rebooking note's by default. */
  addedLine?: string;
}

const NUDGE_ADDED =
  'Below it I add the open time, your booking link, your business name and address, and an unsubscribe link.';

const field = cx(fieldStyle, 'min-h-12 py-3');

/**
 * A rebooking email's words on its "Needs your OK" card (S36, ADR-0040): shown as plain text,
 * exactly what will be sent above the booking time, link and footer the business adds. Whoever
 * may approve it may edit it first; saving replaces the proposal (a new fingerprint), so the
 * card then approves the edited words, never the old ones.
 */
export function DraftEditor({
  draft,
  canEdit,
  onSave,
  folded = false,
  addedLine = NUDGE_ADDED,
}: DraftEditorProps) {
  const emailId = useId();
  const [shown, setShown] = useState(!folded);
  const subjectId = useId();
  const bodyId = useId();
  const countId = useId();
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const words = wordCount(body);

  if (!editing) {
    return (
      <section
        aria-label="The email"
        className="flex flex-col gap-2 rounded-md bg-surface-2 p-4 type-body text-ink"
        data-testid="nudge-draft"
      >
        {shown ? (
          <div id={emailId} className="flex flex-col gap-2">
            <p className="m-0">
              <span className="font-semibold">Subject:</span> {draft.subject}
            </p>
            <p className="m-0 whitespace-pre-wrap">{draft.body}</p>
            <p className="m-0 type-caption text-ink-2">{addedLine}</p>
          </div>
        ) : null}
        {folded || canEdit ? (
          <div className="flex flex-wrap gap-2">
            {folded ? (
              <button
                type="button"
                className={buttonStyle({ variant: 'quiet', size: 'sm' })}
                aria-expanded={shown}
                aria-controls={shown ? emailId : undefined}
                onClick={() => {
                  setShown(!shown);
                }}
              >
                See the email
              </button>
            ) : null}
            {canEdit ? (
              <button
                type="button"
                className={buttonStyle({ variant: 'secondary', size: 'sm' })}
                onClick={() => {
                  setSubject(draft.subject);
                  setBody(draft.body);
                  setError(null);
                  setEditing(true);
                }}
              >
                Edit the words
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <form
      aria-label="Edit the email"
      className="flex flex-col gap-2 rounded-md bg-surface-2 p-4 type-body text-ink"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        void onSave({ subject, body }).then((failed) => {
          setBusy(false);
          if (failed === null) setEditing(false);
          else setError(failed);
        });
      }}
    >
      <label htmlFor={subjectId} className="font-semibold">
        Subject
      </label>
      <input
        id={subjectId}
        className={field}
        value={subject}
        maxLength={DRAFT_LIMITS.subjectMax}
        onChange={(event) => {
          setSubject(event.target.value);
        }}
      />
      <label htmlFor={bodyId} className="font-semibold">
        Message
      </label>
      <textarea
        id={bodyId}
        className={cx(field, 'min-h-32')}
        value={body}
        maxLength={DRAFT_LIMITS.bodyMax}
        aria-describedby={countId}
        onChange={(event) => {
          setBody(event.target.value);
        }}
      />
      <p
        id={countId}
        className={cx(
          'm-0 type-caption',
          words > DRAFT_LIMITS.maxWords ? 'text-danger' : 'text-ink-2',
        )}
      >
        {words} of {DRAFT_LIMITS.maxWords} words. No links, email addresses or phone numbers: I add
        the booking link.
      </p>
      {error === null ? null : (
        <p role="alert" className="m-0 text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy || words > DRAFT_LIMITS.maxWords}
          className={buttonStyle({ size: 'sm' })}
        >
          Save the words
        </button>
        <button
          type="button"
          disabled={busy}
          className={buttonStyle({ variant: 'secondary', size: 'sm' })}
          onClick={() => {
            setEditing(false);
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
