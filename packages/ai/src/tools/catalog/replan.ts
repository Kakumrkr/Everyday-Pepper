import {
  changeBookingIn,
  getBookingIn,
  lockReplanCard,
  replanTargetKey,
  VisitNotReplannableError,
} from '@pepper/appointments';
import {
  BookingIdSchema,
  StaffMemberIdSchema,
  TimeOffIdSchema,
  UtcDateTimeSchema,
  type AutonomyAction,
  type TrustJson,
} from '@pepper/contracts';
import { UndoRefusedError } from '@pepper/core';
import { findTimeOff, lockBooking } from '@pepper/db';
import { z } from 'zod';
import { localOf } from '../local-time.js';
import type { Performed, ToolScope, WriteScope, WriteTool } from '../tool.js';
import { moveBooking } from './bookings.js';
import { sendClientMessage } from './client-messages.js';
import { bookingView, clientNames, directoryOf, domainOptions } from './shared.js';

// The day re-planner's card (S83, ADR-0075; AC-X-256…258): a staff member's new time off covers
// a visit booked today or tomorrow, and the domain's planner chose what to do with it: the same
// time with a colleague, the nearest free time with the same staff member, or a note asking the
// client for a new time. The time off's own transaction proposes one card per visit; it is
// never offered to the model. Approving it runs the very tools a member would use: `move_booking`
// (the client gets the usual "moved" email; Undo puts the visit back) or `send_client_message`
// (Undo takes the note back until it leaves). Owners and managers decide, whoever's visit it is.

const OptionArg = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('colleague'),
    staffMemberId: z.uuid(),
    startsAt: UtcDateTimeSchema,
  }),
  z.strictObject({ kind: z.literal('later'), startsAt: UtcDateTimeSchema }),
  z.strictObject({ kind: z.literal('ask') }),
]);

const ReplanArgs = z.strictObject({
  bookingId: z.uuid(),
  /** The time off that covers it: removing it takes the card away. */
  timeOffId: z.uuid(),
  /** The visit as the card shows it: a visit moved or given to someone since is left alone. */
  startsAt: UtcDateTimeSchema,
  staffMemberId: z.uuid(),
  option: OptionArg,
});
type ReplanArgs = z.output<typeof ReplanArgs>;

/** A move's inverse, as `move_booking` records it. */
const MoveBack = z.strictObject({
  bookingId: BookingIdSchema,
  from: z.strictObject({ startsAt: UtcDateTimeSchema, staffMemberId: StaffMemberIdSchema }),
  to: z.strictObject({ startsAt: UtcDateTimeSchema, staffMemberId: StaffMemberIdSchema }),
});

/** Undo takes the note back, or puts the visit back. */
const ReplanInverse = z.strictObject({
  kind: z.enum(['move', 'ask']),
  inner: z.json(),
});

/**
 * The note asking the client for a new time: the business's words, with no reason (a staff
 * member's time off is their own) and no contact (the email comes from the business).
 */
export const REPLAN_ASK_NOTE =
  'We can’t keep your visit at this time after all, sorry. Reply with a time that suits you and we’ll move it.';

function actionsOf(args: ReplanArgs): readonly [AutonomyAction, ...AutonomyAction[]] {
  return args.option.kind === 'ask' ? ['message.client'] : ['booking.move', 'message.confirmation'];
}

/** The visit still as the card showed it, covered by the same time off; else the card is stale. */
async function checkStillCovered(scope: WriteScope, args: ReplanArgs) {
  const id = BookingIdSchema.parse(args.bookingId);
  // Locked before it is read (S83 review), its card first as every booking write takes them: an
  // approval racing another write of the visit reads it as that write left it, and is refused.
  await lockReplanCard(scope.tx, id);
  await lockBooking(scope.tx, id);
  const booking = await getBookingIn(scope.tx, scope.actor, id);
  if (
    booking.status !== 'confirmed' ||
    Date.parse(booking.startsAt) !== Date.parse(args.startsAt) ||
    booking.staffMemberId !== args.staffMemberId
  ) {
    throw new VisitNotReplannableError('changed');
  }
  if ((await findTimeOff(scope.tx, TimeOffIdSchema.parse(args.timeOffId))) === undefined) {
    throw new VisitNotReplannableError('time_off_removed');
  }
  return booking;
}

export const replanVisit: WriteTool = {
  kind: 'write',
  name: 'replan_visit',
  version: 1,
  localTimes: false,
  tier: 'external_or_irreversible',
  guide: {
    use: 'Move, or ask the client about, a visit a new time off covers (the time off proposes it; never offered to the model).',
    avoid: ['for anything the member asks in the chat'],
    returns: 'the re-plan waiting for the owner’s OK.',
    // Never offered to the model, so never read: they only satisfy the guide's shape.
    examples: [
      { say: 'Jess is off today', args: { bookingId: { $any: true } } },
      { say: 'Move Jess’s visits', args: { bookingId: { $any: true } } },
    ],
  },
  args: ReplanArgs,
  actions: (args: ReplanArgs) => actionsOf(args),
  async perform(scope, raw): Promise<Performed> {
    const args = ReplanArgs.parse(raw);
    const booking = await checkStillCovered(scope, args);
    const shared = { replanTimeOffId: args.timeOffId, replanKind: args.option.kind };
    if (args.option.kind === 'ask') {
      const asked = await sendClientMessage.perform(scope, {
        bookingId: booking.id,
        kind: 'note',
        minutesLate: null,
        note: REPLAN_ASK_NOTE,
      });
      const directory = await directoryOf(scope);
      const names = await clientNames(scope, [booking.clientId]);
      const view = bookingView(scope, directory, names, booking);
      return {
        ...asked,
        targetKey: replanTargetKey(booking.id),
        appointmentStartsAt: new Date(booking.startsAt),
        after: {
          ...asked.after,
          clientName: view.clientName,
          serviceName: view.serviceName,
          staffName: view.staffName,
          ...shared,
        },
        inverse: { kind: 'ask', inner: asked.inverse } satisfies TrustJson,
        summary: `No one is free for ${view.clientName}’s ${view.serviceName.toLowerCase()} ${view.date} at ${view.time}. Ask them for a new time?`,
      };
    }
    const to = args.option.startsAt;
    const local = localOf(scope.timeZone, to);
    const moved = await moveBooking.perform(
      scope,
      moveBooking.args.parse({
        bookingId: booking.id,
        date: local.date,
        time: local.time,
        staffMemberId: args.option.kind === 'colleague' ? args.option.staffMemberId : null,
        emailClient: true,
      }),
    );
    return {
      ...moved,
      targetKey: replanTargetKey(booking.id),
      // Owners and managers decide, whoever's visit it is.
      recordOwner: null,
      after: { ...moved.after, ...shared },
      inverse: { kind: 'move', inner: moved.inverse } satisfies TrustJson,
    };
  },
  async undo(scope: ToolScope, inverse: TrustJson) {
    const { kind, inner } = ReplanInverse.parse(inverse);
    if (kind === 'ask') {
      await sendClientMessage.undo(scope, inner);
      return;
    }
    // Back exactly where it was: inside the time off, so as the owner's override (the hours and
    // rules give way, another booking never does). Approvers are owners and managers.
    const { bookingId, from, to } = MoveBack.parse(inner);
    const current = await getBookingIn(scope.tx, scope.actor, bookingId);
    if (
      current.status !== 'confirmed' ||
      current.startsAt !== to.startsAt ||
      current.staffMemberId !== to.staffMemberId
    ) {
      throw new UndoRefusedError('changed_since');
    }
    await changeBookingIn(
      scope.tx,
      scope.actor,
      bookingId,
      {
        startsAt: from.startsAt,
        staffMemberId: from.staffMemberId,
        override: true,
        notifyClient: false,
      },
      domainOptions(scope),
    );
  },
};
