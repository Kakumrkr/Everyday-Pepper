import { TenantIdSchema, type TenantId } from '@pepper/contracts';
import {
  createBusiness,
  createClient,
  saveFact,
  updateBookingPage,
  type Actor,
} from '@pepper/core';
import { withTenant, type Database } from '@pepper/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { replaceWorkingHours } from './services/hours.js';
import { createService } from './services/services.js';
import { shopFactsIn } from './services/shop-facts.js';
import { createStaffMember } from './services/staff.js';
import { insertUser, startTestDatabase, type TestDatabase } from './test-support.js';

// The shop's facts (S82a, ADR-0074; AC-X-250): what an answer to a client may say, from the
// business's own data only, never a client's, and never another business's.

let database: TestDatabase;
let db: Database;
let slugs = 0;

beforeAll(async () => {
  database = await startTestDatabase();
  db = database.app.db;
});

afterAll(async () => {
  await database.stop();
});

async function newBusiness(name: string): Promise<{ tenantId: TenantId; owner: Actor }> {
  slugs += 1;
  const ownerId = await insertUser(db, 'Ana');
  const tenant = await createBusiness(db, ownerId, {
    name,
    slug: `shop-facts-${String(slugs)}`,
    timeZone: 'America/New_York',
  });
  const tenantId = TenantIdSchema.parse(tenant.id);
  return { tenantId, owner: { context: { tenantId, userId: ownerId, role: 'owner' } } };
}

describe('shopFactsIn (AC-X-250)', () => {
  it("writes the business's services, deposits, hours, address, policy and saved facts", async () => {
    const { tenantId, owner } = await newBusiness('Southside Cuts');
    const fade = await createService(db, owner, {
      name: 'Fade',
      durationMinutes: 30,
      priceFromCents: 3500,
      deposit: { kind: 'fixed', amountCents: 1000 },
    });
    await createService(db, owner, {
      name: 'Colour',
      durationMinutes: 90,
      priceFromCents: 8000,
      priceToCents: 12_000,
    });
    await createService(db, owner, { name: 'Old cut', durationMinutes: 30, active: false });
    const jess = await createStaffMember(db, owner, { displayName: 'Jess', serviceIds: [fade.id] });
    const sam = await createStaffMember(db, owner, { displayName: 'Sam', serviceIds: [fade.id] });
    await replaceWorkingHours(db, owner, jess.id, {
      intervals: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: '09:00', end: '17:00' })),
    });
    await replaceWorkingHours(db, owner, sam.id, {
      intervals: [
        { weekday: 5, start: '12:00', end: '20:00' },
        // A gap on Saturday is never called open (S82a review).
        { weekday: 6, start: '10:00', end: '12:00' },
        { weekday: 6, start: '14:00', end: '18:00' },
      ],
    });
    await updateBookingPage(db, owner, {
      publicAddress: '120 Main St, Brooklyn',
      cancellationPolicy: 'Please give us a day.',
      depositRefundHours: 24,
      cancellationFees: {
        lateCancel: { kind: 'fixed', amountCents: 2000 },
        noShow: { kind: 'none' },
      },
    });
    await saveFact(db, owner, {
      subject: { type: 'business' },
      key: 'parking',
      value: 'Free lot behind the shop',
    });
    await saveFact(db, owner, {
      subject: { type: 'business' },
      key: 'owner_health',
      value: 'Private',
      sensitive: true,
    });
    const maria = await createClient(db, owner, {
      name: 'Maria Lopez',
      email: 'maria@example.test',
    });
    await saveFact(db, owner, {
      subject: { type: 'client', id: maria.id },
      key: 'allergy',
      value: 'Latex',
    });

    const facts = await withTenant(db, tenantId, (tx) => shopFactsIn(tx));
    const byRef = Object.fromEntries(facts.map((fact) => [fact.ref, fact]));
    expect(facts.map((fact) => fact.kind)).toEqual([
      'service',
      'service',
      'deposit',
      'hours',
      'address',
      'policy',
      'saved',
    ]);
    expect(byRef[`service:${fade.id}`]).toMatchObject({
      label: 'Fade',
      text: 'Fade: $35, 30 minutes',
      amountsCents: [3500],
    });
    expect(facts[0]).toMatchObject({ label: 'Colour', text: 'Colour: $80 to $120, 90 minutes' });
    expect(byRef[`deposit:${fade.id}`]?.amountsCents).toEqual([1000]);
    expect(byRef['hours']?.text).toBe(
      'Open (local time): Mon 09:00-17:00; Tue 09:00-17:00; Wed 09:00-17:00; Thu 09:00-17:00; Fri 09:00-20:00; Sat 10:00-12:00, 14:00-18:00; Sun closed.',
    );
    expect(byRef['address']?.text).toContain('120 Main St, Brooklyn');
    expect(byRef['policy']?.text).toContain('Please give us a day.');
    expect(byRef['policy']?.amountsCents).toEqual([2000]);
    const saved = facts.find((fact) => fact.kind === 'saved');
    expect(saved).toMatchObject({ label: 'parking', text: 'parking: Free lot behind the shop' });
    // Never an inactive service, a sensitive fact or a client's.
    const all = JSON.stringify(facts);
    for (const word of ['Old cut', 'Private', 'Latex', 'Maria']) expect(all).not.toContain(word);
  });

  it("reads only the transaction's business", async () => {
    const a = await newBusiness('Plum Salon');
    const b = await newBusiness('Juniper Hair Studio');
    await createService(db, a.owner, {
      name: 'Lash lift',
      durationMinutes: 45,
      priceFromCents: 6000,
    });
    await saveFact(db, a.owner, {
      subject: { type: 'business' },
      key: 'wifi',
      value: 'Guests welcome',
    });
    const facts = await withTenant(db, b.tenantId, (tx) => shopFactsIn(tx));
    expect(facts).toEqual([]);
  });
});
