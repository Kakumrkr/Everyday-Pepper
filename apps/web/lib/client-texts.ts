import { formatInstant, type BadgeTone } from '@pepper/ui';
import { SMS_PURPOSE_WORDINGS } from '@pepper/contracts';
import type {
  BookingTextKind,
  ClientTexts,
  ClientTextsConsent,
  LastText,
  LastTextReason,
  SmsConsentSource,
} from '@pepper/contracts';

// The words of a client's "Text messages" section (S61.2, AC-X-66, AC-X-67): where their texts
// stand in one line, what to do next, and the record behind it ("when did they say yes?").

export interface TextsSummary {
  badge: { text: string; tone: BadgeTone };
  /** The one line: on since when and how, or why they are off. */
  line: string;
  /** What happens next, or what the owner can do. */
  next: string;
}

const HOW: Record<SmsConsentSource, string> = {
  booking_page: 'on your booking page',
  member_settings: 'in their Pepper settings',
  // S79: a waitlist client's texts about openings.
  waitlist_join: 'when they joined your waitlist online',
  staff_recorded: 'to your team, when added to the waitlist',
};

/** What each consent lets the business text, as its heading on the profile (S80 top-up). */
export const PURPOSE_LABEL: Record<ClientTextsConsent['purpose'], string> = {
  appointments: 'Appointment texts',
  waitlist_offer: 'Waitlist openings',
};

/** A day with its year, in the business's time zone: "Nov 12, 2026". */
export function consentDayLabel(timeZone: string, instant: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(instant));
}

/**
 * The moment, to the minute, in the business's time zone, with its year (a consent is a record):
 * "Thu, Nov 12, 2026, 12:00 pm", "am" as the profile's other times write it (S81a.2, AC-X-248).
 */
export function consentMomentLabel(timeZone: string, instant: string): string {
  return (
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
      .formatToParts(new Date(instant))
      // Lower-case "pm" after a no-break space, as `formatInstant` writes it, so it never wraps
      // away from its time. The space before it is set here: runtimes' Intl differ (a narrow
      // no-break space in some, a plain one in others).
      .map((part, index, parts) =>
        part.type === 'dayPeriod'
          ? part.value.toLowerCase()
          : parts[index + 1]?.type === 'dayPeriod'
            ? '\u00a0'
            : part.value.replace(/[\u202f\u00a0]/g, ' '),
      )
      .join('')
  );
}

/** How a consent was given, in words. */
export function consentHowLabel(source: SmsConsentSource): string {
  return source === 'staff_recorded'
    ? 'Told your team, when added to the waitlist'
    : `Ticked the box ${HOW[source]}`;
}

export function textsSummary(
  texts: ClientTexts,
  name: string,
  options: { timeZone: string; hasPhone: boolean },
): TextsSummary {
  const { consent } = texts;
  switch (texts.status) {
    case 'on':
      return {
        badge: { text: 'On', tone: 'ok' },
        line: consent === null ? 'Texts are on.' : onLine(consent, options.timeZone),
        next: onNext(texts),
      };
    case 'opted_out':
      return {
        badge: { text: 'Off', tone: 'warn' },
        line: 'They replied STOP, so no texts go to their number.',
        next: `${name} can reply START to get texts again. Until then I email them.`,
      };
    case 'stopped':
      return {
        badge: { text: 'Off', tone: 'neutral' },
        line:
          consent?.stoppedAt === null || consent === null
            ? 'Texts are off.'
            : `Texts stopped ${consentDayLabel(options.timeZone, consent.stoppedAt)}.`,
        next: `I email ${name} instead. They can say yes again by ticking the box when they next book online.`,
      };
    case 'never':
      return {
        badge: { text: 'Not asked', tone: 'neutral' },
        line: `${name} hasn’t said yes to texts.`,
        next: !options.hasPhone
          ? 'Add their mobile number first. They can say yes when they book online.'
          : texts.textable
            ? 'They can tick the box when they book online. Until then I email them.'
            : 'Their number can’t get texts: I text US and Canadian numbers only.',
      };
  }
}

/** What texts go, by the consents in force (S80 top-up: both, when they said yes to both). */
function onNext(texts: ClientTexts): string {
  const purposes = new Set(
    texts.consents.filter((given) => !given.optedOut).map((given) => given.purpose),
  );
  const { consent } = texts;
  if (purposes.size === 0 && consent !== null) {
    purposes.add(
      SMS_PURPOSE_WORDINGS.waitlist_offer.includes(consent.wordingVersion)
        ? 'waitlist_offer'
        : 'appointments',
    );
  }
  const stop = 'They can reply STOP at any time.';
  if (purposes.has('appointments') && purposes.has('waitlist_offer')) {
    return `I text their confirmations and reminders, and when a time they’re waiting for opens up. ${stop}`;
  }
  return purposes.has('waitlist_offer')
    ? `I text them when a time they’re waiting for opens up. ${stop}`
    : `I text their confirmations and reminders. ${stop}`;
}

function onLine(consent: NonNullable<ClientTexts['consent']>, timeZone: string): string {
  return `Said yes ${consentDayLabel(timeZone, consent.givenAt)} ${HOW[consent.source]}.`;
}

const KIND: Record<BookingTextKind, string> = {
  opt_in: 'the welcome text',
  confirmation: 'a booking confirmation',
  confirm_ask: 'the ask to confirm',
  day_before: 'the reminder the day before',
  same_day: 'the reminder on the day',
};

const NOT_SENT: Record<LastTextReason, string> = {
  opted_out: 'they replied STOP',
  no_consent: 'they hadn’t said yes to texts',
  not_textable: 'their number can’t get texts',
  failed: 'the text service failed',
};

/**
 * A time on a client's profile: when a text in its thread came or went (S81a top-up, AC-X-241),
 * the last text and the visits (S81a.2, AC-X-248). Written the way Home's cards write it,
 * "Sat, Nov 28, 9:11 am": one time format across Home and the whole profile.
 */
export function profileTimeLabel(timeZone: string, at: string): string {
  return formatInstant(at, timeZone);
}

/**
 * The profile's last-text line (S62.2, AC-X-78): what it was, when it went (or will, after the
 * quiet hours) and whether it arrived; `null` when the business never texted them.
 */
export function lastTextLine(last: LastText | null, timeZone: string): string | null {
  if (last === null) return null;
  const what = KIND[last.kind];
  const when = profileTimeLabel(timeZone, last.at);
  switch (last.state) {
    case 'waiting':
      return `Next text: ${what}, waiting to go ${when}.`;
    case 'sent':
      return `Last text: ${what}, sent ${when}. No delivery report yet.`;
    case 'delivered':
      return `Last text: ${what}, sent ${when}. Delivered.`;
    case 'not_delivered':
      return `Last text: ${what}, ${when}. Not delivered: their carrier turned it away.`;
    case 'not_sent':
      return last.reason === null
        ? `Last text: ${what}, ${when}. Not sent.`
        : `Last text: ${what}, ${when}. Not sent: ${NOT_SENT[last.reason]}.`;
  }
}
