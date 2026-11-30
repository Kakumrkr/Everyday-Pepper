import { addTimeOff, changeBooking, createBooking, removeTimeOff } from '@pepper/appointments';
import {
  BookingIdSchema,
  type ActionProposal,
  type Booking,
  type Client,
  type Service,
  type TimeOff,
} from '@pepper/contracts';
import { listPendingProposals } from '@pepper/core';
import { findBooking, withTenant, type Database } from '@pepper/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approveToolProposal, undoToolAction } from '../tools/registry.js';
import {
  depsFor,
  newWorld,
  startTestDatabase,
  type TestDatabase,
  type World,
} from '../tools/test-support.js';
import { proposeDayReplanIn, type DayReplanResult } from './replan.js';

// The day re-planner's cards (S83, ADR-0075; AC-X-256, AC-X-258) against real Postgres. The
// world's clock is Monday 2 November 7:00 am in New York; Jess and Marco work 9–5 on weekdays,
// Marco does haircuts only. Jess takes time off over visits booked today or tomorrow.

let database: TestDatabase;
let db: Database;

beforeAll(async () => {
  database = await startTestDatabase();
  db = database.app.db;
});

afterAll(async () => {
  await database.stop();
});

/** `HH:MM` on a day of the week of 2 November 2026 in New York (UTC-5), as an instant. */
const at = (day: number, time: string) => {
  const [h = 0, m = 0] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, day, h + 5, m)).toISOString();
};
const MONDAY = 2;
const TUESDAY = 3;
const WEDNESDAY = 4;

async function book(w: World, client: Client, service: Service, startsAt: string) {
  return createBooking(
    db,
    w.owner,
    {
      clientId: client.id,
      serviceId: service.id,
      staffMemberId: w.jessStaff.id,
      startsAt,
      notifyClient: false,
    },
    { clock: w.clock },
  );
}

/** Jess off [from, to), proposing the re-plan as the api does. */
async function jessOff(
  w: World,
  from: string,
  to: string,
): Promise<{ entry: TimeOff; result: DayReplanResult }> {
  let result: DayReplanResult = { visits: 0, cards: 0 };
  const entry = await addTimeOff(
    db,
    w.owner,
    w.jessStaff.id,
    { startsAt: from, endsAt: to },
    {
      onAdded: async (tx, added) => {
        result = await proposeDayReplanIn(tx, depsFor(w, w.owner), added);
      },
    },
  );
  return { entry, result };
}

async function replanCards(w: World): Promise<ActionProposal[]> {
  const pending = await listPendingProposals(db, w.owner, { clock: w.clock });
  return pending.filter((proposal) => proposal.tool === 'replan_visit');
}

interface Preview {
  after?: Record<string, unknown>;
  emails?: unknown[];
  summary?: string;
}
const previewOf = (card: ActionProposal | undefined) => (card?.preview ?? {}) as Preview;

function cardFor(cards: readonly ActionProposal[], booking: Booking): ActionProposal {
  const card = cards.find(
    (c) => (c.payload as { bookingId?: unknown } | null)?.bookingId === booking.id,
  );
  if (card === undefined) throw new Error(`no card for ${booking.id}`);
  return card;
}

async function rowOf(w: World, booking: Booking) {
  return withTenant(db, w.tenantId, (tx) => findBooking(tx, BookingIdSchema.parse(booking.id)));
}

describe('a time off over booked visits (AC-X-256)', () => {
  it('proposes a colleague at the same time, else the nearest time with the same staff member', async () => {
    const w = await newWorld(db);
    const maria = await book(w, w.maria, w.haircut, at(MONDAY, '10:00'));
    const sara = await book(w, w.sara, w.colour, at(MONDAY, '14:00'));
    const { result } = await jessOff(w, at(MONDAY, '00:00'), at(TUESDAY, '00:00'));
    expect(result).toEqual({ visits: 2, cards: 2 });

    const cards = await replanCards(w);
    expect(cards).toHaveLength(2);
    // Marco does haircuts and is free at 10.
    expect(previewOf(cardFor(cards, maria)).after).toMatchObject({
      staffName: 'Marco',
      time: '10:00',
      date: '2026-11-02',
      replanKind: 'colleague',
    });
    // Nobody else does colour: Jess's nearest free time, Tuesday at 9.
    expect(previewOf(cardFor(cards, sara)).after).toMatchObject({
      staffName: 'Jess',
      time: '09:00',
      date: '2026-11-03',
      replanKind: 'later',
    });
    for (const card of cards) expect(card.action).toBe('booking.move');
    // Nothing moved yet.
    expect((await rowOf(w, maria))?.staffMemberId).toBe(w.jessStaff.id);
  });

  it('asks the client when no one is free within two weeks', async () => {
    const w = await newWorld(db);
    const sara = await book(w, w.sara, w.colour, at(MONDAY, '14:00'));
    await jessOff(w, at(MONDAY, '00:00'), at(MONDAY + 21, '00:00'));
    const [card] = await replanCards(w);
    expect(card?.action).toBe('message.client');
    expect(previewOf(card).after).toMatchObject({
      replanKind: 'ask',
      clientName: 'Sara K.',
      serviceName: 'Colour',
    });
    expect(previewOf(card).emails).toEqual([
      { template: 'client_message', clientId: sara.clientId },
    ]);
  });

  it('leaves visits after tomorrow, and those not covered, to the calendar', async () => {
    const w = await newWorld(db);
    await book(w, w.maria, w.haircut, at(WEDNESDAY, '10:00'));
    await book(w, w.sara, w.haircut, at(MONDAY, '15:00'));
    const { result } = await jessOff(w, at(MONDAY, '09:00'), at(WEDNESDAY, '17:00'));
    // Monday 3 pm is covered; Wednesday is after tomorrow.
    expect(result).toEqual({ visits: 1, cards: 1 });
    const { result: none } = await jessOff(w, at(TUESDAY, '12:00'), at(TUESDAY, '13:00'));
    expect(none).toEqual({ visits: 0, cards: 0 });
  });

  it('is for owners and managers: a staff member sees no card and can’t approve one', async () => {
    const w = await newWorld(db);
    await book(w, w.maria, w.haircut, at(MONDAY, '10:00'));
    await jessOff(w, at(MONDAY, '00:00'), at(TUESDAY, '00:00'));
    const [card] = await replanCards(w);
    if (card === undefined) throw new Error('no card');
    const jessSees = await listPendingProposals(db, w.jess, { clock: w.clock });
    expect(jessSees.filter((p) => p.tool === 'replan_visit')).toEqual([]);
    await expect(
      approveToolProposal(depsFor(w, w.jess), card.id, card.fingerprint),
    ).rejects.toThrow();
  });

  it('keeps another business’s cards out of reach', async () => {
    const w = await newWorld(db);
    const other = await newWorld(db);
    await book(w, w.maria, w.haircut, at(MONDAY, '10:00'));
    await jessOff(w, at(MONDAY, '00:00'), at(TUESDAY, '00:00'));
    const [card] = await replanCards(w);
    if (card === undefined) throw new Error('no card');
    expect(await replanCards(other)).toEqual([]);
    await expect(
      approveToolProposal(depsFor(other, other.owner), card.id, card.fingerprint),
    ).rejects.toThrow();
  });
});

describe('approving some of a re-plan (AC-X-258)', () => {
  it('moves only the approved visit, emails its client, and its Undo puts it back', async () => {
    const w = await newWorld(db);
    const maria = await book(w, w.maria, w.haircut, at(MONDAY, '10:00'));
    const sara = await book(w, w.sara, w.colour, at(MONDAY, '14:00'));
    await jessOff(w, at(MONDAY, '00:00'), at(TUESDAY, '00:00'));
    const cards = await replanCards(w);
    const card = cardFor(cards, maria);

    const result = await approveToolProposal(depsFor(w, w.manager), card.id, card.fingerprint);
    expect(result.kind).toBe('executed');
    if (result.kind !== 'executed') return;
    expect(result.execution.outboxMessageIds).toHaveLength(1);
    expect((await rowOf(w, maria))?.staffMemberId).toBe(w.marcoStaff.id);
    // Sara's card still waits, and her visit is untouched.
    expect((await replanCards(w)).map((c) => c.id)).toEqual([cardFor(cards, sara).id]);
    expect((await rowOf(w, sara))?.startsAt.toISOString()).toBe(at(MONDAY, '14:00'));

    const undone = await undoToolAction(depsFor(w, w.manager), result.execution.id, null);
    expect(undone.execution.undoneAt).not.toBeNull();
    const back = await rowOf(w, maria);
    expect(back?.staffMemberId).toBe(w.jessStaff.id);
    expect(back?.startsAt.toISOString()).toBe(at(MONDAY, '10:00'));
  });

  it('takes the card away when the visit is moved some other way', async () => {
    const w = await newWorld(db);
    const maria = await book(w, w.maria, w.haircut, at(MONDAY, '10:00'));
    await jessOff(w, at(MONDAY, '00:00'), at(TUESDAY, '00:00'));
    expect(await replanCards(w)).toHaveLength(1);
    await changeBooking(
      db,
      w.owner,
      BookingIdSchema.parse(maria.id),
      { startsAt: at(WEDNESDAY, '11:00'), notifyClient: false },
      { clock: w.clock },
    );
    expect(await replanCards(w)).toEqual([]);
  });

  it('takes the cards away when the time off is removed', async () => {
    const w = await newWorld(db);
    await book(w, w.maria, w.haircut, at(MONDAY, '10:00'));
    await book(w, w.sara, w.colour, at(MONDAY, '14:00'));
    const { entry } = await jessOff(w, at(MONDAY, '00:00'), at(TUESDAY, '00:00'));
    expect(await replanCards(w)).toHaveLength(2);
    await removeTimeOff(db, w.owner, w.jessStaff.id, entry.id, { clock: w.clock });
    expect(await replanCards(w)).toEqual([]);
  });

  it('takes away only the removed time off’s cards', async () => {
    const w = await newWorld(db);
    const maria = await book(w, w.maria, w.haircut, at(MONDAY, '10:00'));
    const sara = await book(w, w.sara, w.haircut, at(TUESDAY, '15:00'));
    const { entry: monday } = await jessOff(w, at(MONDAY, '09:00'), at(MONDAY, '12:00'));
    await jessOff(w, at(TUESDAY, '14:00'), at(TUESDAY, '17:00'));
    expect(await replanCards(w)).toHaveLength(2);
    await removeTimeOff(db, w.owner, w.jessStaff.id, monday.id, { clock: w.clock });
    const left = await replanCards(w);
    expect(left.map((c) => (c.payload as { bookingId?: string }).bookingId)).toEqual([sara.id]);
    expect((await rowOf(w, maria))?.staffMemberId).toBe(w.jessStaff.id);
  });

  it('leaves one outcome when an approval and a move race', async () => {
    for (let round = 0; round < 3; round += 1) {
      const w = await newWorld(db);
      const maria = await book(w, w.maria, w.haircut, at(MONDAY, '10:00'));
      await jessOff(w, at(MONDAY, '00:00'), at(TUESDAY, '00:00'));
      const [card] = await replanCards(w);
      if (card === undefined) throw new Error('no card');
      const [approval, move] = await Promise.allSettled([
        approveToolProposal(depsFor(w, w.owner), card.id, card.fingerprint),
        changeBooking(
          db,
          w.owner,
          BookingIdSchema.parse(maria.id),
          { startsAt: at(WEDNESDAY, '11:00'), notifyClient: false },
          { clock: w.clock },
        ),
      ]);
      // Whichever came first, no card is left waiting and the visit is where the sides that
      // succeeded put it (a side Postgres turned away changed nothing).
      expect(await replanCards(w)).toEqual([]);
      const approved = approval.status === 'fulfilled' && approval.value.kind === 'executed';
      const moved = move.status === 'fulfilled';
      expect(approved || moved, String(move.status === 'rejected' ? move.reason : '')).toBe(true);
      const row = await rowOf(w, maria);
      expect(row?.staffMemberId).toBe(approved ? w.marcoStaff.id : w.jessStaff.id);
      expect(row?.startsAt.toISOString()).toBe(
        at(moved ? WEDNESDAY : MONDAY, moved ? '11:00' : '10:00'),
      );
    }
  });

  it('changes nothing when the proposed time was taken meanwhile', async () => {
    const w = await newWorld(db);
    const maria = await book(w, w.maria, w.haircut, at(MONDAY, '10:00'));
    await jessOff(w, at(MONDAY, '00:00'), at(TUESDAY, '00:00'));
    const [card] = await replanCards(w);
    if (card === undefined) throw new Error('no card');
    await createBooking(
      db,
      w.owner,
      {
        clientId: w.sarah.id,
        serviceId: w.haircut.id,
        staffMemberId: w.marcoStaff.id,
        startsAt: at(MONDAY, '10:00'),
        notifyClient: false,
      },
      { clock: w.clock },
    );
    const result = await approveToolProposal(depsFor(w, w.owner), card.id, card.fingerprint);
    expect(result.kind).not.toBe('executed');
    expect((await rowOf(w, maria))?.staffMemberId).toBe(w.jessStaff.id);
  });
});
