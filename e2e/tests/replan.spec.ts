import {
  addDays,
  BookingSchema,
  ClientSchema,
  formatDate,
  ServiceSchema,
  StaffMemberSchema,
  toZoned,
} from '@pepper/contracts';
import { expect, test, type Page } from '@playwright/test';
import { callApi, hydrated, onboardOwner, ownClientAddress } from './helpers.js';
import { expectTapTargets } from './tap-targets.js';

// The day re-planner at 375 px (S83, AC-X-256…259): Jess has two visits booked in the next few
// hours and takes today and tomorrow off on her team page. The editor says the visits are booked
// and where their moves wait; Home shows one card naming each client and service in full: Maria
// to Marco at the same time, Dee to Jess's nearest free time after the time off (Marco is booked
// then). The owner moves Maria alone, Dee's row keeps waiting, and Maria's own Undo puts her
// back. The shop is open around the clock with no notice, so the test runs at any hour.

test.beforeEach(async ({ context }) => {
  await ownClientAddress(context);
});

const ALL_DAY = {
  intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start: '00:00', end: '24:00' })),
};
const HALF_HOUR = 30 * 60_000;
const passThrough = { parse: (body: unknown) => body };

async function shop(page: Page) {
  const service = await callApi(
    page,
    'POST',
    '/v1/services',
    { name: 'Skin fade and beard sculpt', durationMinutes: 30 },
    ServiceSchema,
  );
  const staff = async (displayName: string) => {
    const member = await callApi(
      page,
      'POST',
      '/v1/staff',
      { displayName, serviceIds: [service.id] },
      StaffMemberSchema,
    );
    await callApi(page, 'PUT', `/v1/staff/${member.id}/hours`, ALL_DAY, passThrough);
    return member;
  };
  const jess = await staff('Jess');
  const marco = await staff('Marco');
  await callApi(
    page,
    'PUT',
    '/v1/rules',
    { rules: [{ type: 'minimum_notice', params: { minutes: 0 } }] },
    passThrough,
  );
  const client = (name: string) =>
    callApi(
      page,
      'POST',
      '/v1/clients',
      { name, email: `${name.split(' ')[0]?.toLowerCase() ?? 'c'}@example.test` },
      ClientSchema,
    );
  const book = async (clientId: string, staffMemberId: string, startsAt: number) =>
    callApi(
      page,
      'POST',
      '/v1/bookings',
      {
        clientId,
        serviceId: service.id,
        staffMemberId,
        startsAt: new Date(startsAt).toISOString(),
        notifyClient: false,
      },
      BookingSchema,
    );
  const first = (Math.floor(Date.now() / HALF_HOUR) + 2) * HALF_HOUR;
  const maria = await book((await client('Maria Lopez')).id, jess.id, first);
  await book((await client('Dee Washington-Okafor')).id, jess.id, first + 2 * HALF_HOUR);
  // Marco is booked at Dee's time, so hers moves to Jess's nearest free time.
  await book((await client('Lee Park')).id, marco.id, first + 2 * HALF_HOUR);
  return { jess, maria };
}

test('a day off over booked visits: one card, approve one, Undo it, the other still waits', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 375, height: 800 });
  await onboardOwner(page);
  const { jess, maria } = await shop(page);

  // Today and tomorrow off, on Jess's team page.
  await page.goto(`/team/${jess.id}`);
  const timeZone = 'America/New_York';
  const today = toZoned(timeZone, Date.now());
  await (await hydrated(page.getByLabel('First day'))).fill(formatDate(today));
  await page.getByLabel('Last day').fill(formatDate(addDays(today, 1)));
  await page.getByRole('button', { name: 'Add time off' }).click();
  await expect(
    page.getByText('Added. 2 visits are booked then: I suggested a move for each on Home.'),
  ).toBeVisible();

  await page.goto('/');
  const card = page.getByRole('article', { name: 'Jess is off: 2 visits to re-plan' });
  await expect(card).toBeVisible();
  const rows = card.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  // The top-up (AC-X-259): each row names the client and the service in full, not cut off.
  const who = card.getByTestId('replan-who');
  await expect(who).toHaveText([
    'Maria L. · Skin fade and beard sculpt',
    'Dee W. · Skin fade and beard sculpt',
  ]);
  for (const line of await who.all()) {
    const clipped = await line.evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(clipped).toBe(false);
  }
  await expect(rows.nth(0)).toContainText('Same time with Marco');
  // Jess's nearest free time is after the time off: the day after tomorrow.
  const later = addDays(today, 2);
  const weekday = new Date(Date.UTC(later.year, later.month - 1, later.day)).toLocaleDateString(
    'en-US',
    { weekday: 'short', timeZone: 'UTC' },
  );
  await expect(rows.nth(1)).toContainText(`Move to ${weekday},`);
  await expect(card.getByRole('button', { name: 'Approve all 2' })).toBeVisible();
  await expectTapTargets(page, 'Home with the re-plan card');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);

  // Approve Maria's move alone: done, with its own Undo; Dee's still waits.
  await rows.nth(0).getByRole('button', { name: 'Move' }).click();
  await expect(rows.nth(0).getByText('Done', { exact: true })).toBeVisible();
  await expect(rows.nth(1).getByRole('button', { name: 'Move' })).toBeVisible();
  await expect(card.getByRole('button', { name: /Approve all/u })).toBeHidden();
  const moved = BookingSchema.parse(
    await (await page.request.get(`/v1/bookings/${maria.id}`)).json(),
  );
  expect(moved.staffMemberId).not.toBe(jess.id);

  await rows.nth(0).getByRole('button', { name: 'Undo' }).click();
  await expect(rows.nth(0).getByText('Undone', { exact: true })).toBeVisible();
  const back = BookingSchema.parse(
    await (await page.request.get(`/v1/bookings/${maria.id}`)).json(),
  );
  expect(back.staffMemberId).toBe(jess.id);
  expect(back.startsAt).toBe(maria.startsAt);
  await expect(rows.nth(1).getByRole('button', { name: 'Move' })).toBeVisible();
});
