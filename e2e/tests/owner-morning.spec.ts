import {
  addDays,
  BookingSchema,
  ClientSchema,
  formatDate,
  fromZoned,
  ServiceSchema,
  StaffMemberSchema,
  TimeOffSchema,
  toZoned,
  WaitlistEntrySchema,
} from '@pepper/contracts';
import { formatSeconds, OwnerClock } from '@pepper/testing';
import { test, type Locator, type Page } from '@playwright/test';
import { expect } from './chat-helpers.js';
import { callApi, hydrated, onboardOwner, ownClientAddress } from './helpers.js';
import { daytimeZone, newPhone, textIn, textTo } from './sms-helpers.js';

// An owner's morning, timed (S87, AC-X-279; the Phase 18 gate's C5 evidence, scorecard §12):
// a day's cards cleared at 375 px on the owner time model (`OwnerClock`, S47.3), each with one
// decision. Two parts, both charged to the same clock:
//   1. The real stack: the cards it makes without a model, cleared for real. Jess takes the
//      next hours off over two visits (the day re-plan, S83), Lena texts a question (S80),
//      yesterday's visit asks for a review (S56a) and the open week (S52). The owner reads each
//      card and decides: Approve all, a typed reply, Approve, Dismiss all.
//   2. The cards a model writes (the stack has no key: no model ever runs in the journeys), read
//      from the gallery at the same width and charged as read once and one tap each: a release at
//      the cut-off (S78.2), a cancel and a move read from texts (S81), an answer from the shop's
//      facts (S82) and a quiet-day plan with Send all (S85).
// The test prints each step, so the scorecard can cite them. S87 measured 4:11 for these 10
// cards, over the 3:00 target (user, S87 D-2); reading is most of it. S87.2 cut the wordiest
// cards' words (AC-X-282, AC-X-283) to 2:57, and the test now fails above the target: a morning
// that grows past it is cut again, never given a higher ceiling (user, S87.2 D-3). The words no
// longer move with the hour it runs: S87's spread came from the open week's day rows (now under
// Why?), and the staff work all day, so the week cards say "N h" and each time keeps its format.

/** The target for a morning's cards (AC-X-279), and the test's ceiling since S87.2. */
const MORNING_TARGET_SECONDS = 180;
const ALL_DAY = {
  intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start: '00:00', end: '24:00' })),
};
const HALF_HOUR = 30 * 60_000;
const REPLY = 'Yes, free parking out back.';
const passThrough = { parse: (body: unknown) => body };

test.beforeEach(async ({ context }) => {
  await ownClientAddress(context);
});

test.use({ viewport: { width: 375, height: 812 } });

/** What a person skims on a card before deciding: its visible words. */
const words = (card: Locator) => card.evaluate((el: HTMLElement) => el.innerText);

async function morningShop(page: Page, timeZone: string) {
  const origin = new URL(page.url()).origin;
  const service = await callApi(
    page,
    'POST',
    '/v1/services',
    { name: 'Skin fade', durationMinutes: 30 },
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
  const client = (name: string, phone?: string) =>
    callApi(
      page,
      'POST',
      '/v1/clients',
      phone === undefined
        ? { name, email: `${name.split(' ')[0]?.toLowerCase() ?? 'c'}@example.test` }
        : { name, phone },
      ClientSchema,
    );
  const book = (clientId: string, staffMemberId: string, startsAt: number, past = false) =>
    callApi(
      page,
      'POST',
      '/v1/bookings',
      {
        clientId,
        serviceId: service.id,
        staffMemberId,
        startsAt: new Date(startsAt).toISOString(),
        ...(past ? { override: true } : { notifyClient: false }),
      },
      BookingSchema,
    );

  // Yesterday's kept visit: this morning's pass asks Maria for a review (no model needed).
  const yesterday = addDays(toZoned(timeZone, Date.now()), -1);
  await book(
    (await client('Maria Lopez')).id,
    jess.id,
    fromZoned(timeZone, yesterday, 11 * 60),
    true,
  );
  const settings = await page.request.fetch('/v1/feed/settings', {
    method: 'PATCH',
    data: {
      mailingAddress: '12 Main St, Springfield, IL 62701',
      reviewUrl: 'https://g.page/r/fade/review',
    },
    headers: { origin },
  });
  expect(settings.status(), await settings.text()).toBe(200);

  // Two visits with Jess in the next hours; Marco is booked at Dee's time.
  const first = (Math.floor(Date.now() / HALF_HOUR) + 2) * HALF_HOUR;
  await book((await client('Ana Ruiz')).id, jess.id, first);
  await book((await client('Dee Washington')).id, jess.id, first + 2 * HALF_HOUR);
  await book((await client('Lee Park')).id, marco.id, first + 2 * HALF_HOUR);
  // Jess takes those hours off: the re-planner proposes a move for each (S83).
  await callApi(
    page,
    'POST',
    `/v1/staff/${jess.id}/time-off`,
    {
      startsAt: new Date(first - HALF_HOUR).toISOString(),
      endsAt: new Date(first + 4 * HALF_HOUR).toISOString(),
    },
    TimeOffSchema,
  );

  // Lena said yes to texts about openings on the waitlist, for the half hour when Jess is off
  // and Marco is booked (a waitlist needs a time with nothing free), got its text, and asks a
  // question.
  const busy = toZoned(timeZone, first + 2 * HALF_HOUR);
  const clock = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const phone = newPhone();
  const lena = await client('Lena Park', phone);
  await callApi(
    page,
    'POST',
    '/v1/waitlist',
    {
      clientId: lena.id,
      serviceId: service.id,
      windows: [
        {
          date: formatDate(busy),
          start: clock(busy.minuteOfDay),
          end: clock(busy.minuteOfDay + 30),
        },
      ],
      smsConsent: { phone, wordingVersion: 'sms-consent-v3' },
    },
    WaitlistEntrySchema,
  );
  await textTo(page, phone, /You're on the waitlist for Skin fade/);
  expect(await textIn(page, phone, 'Is there parking near you?')).toBeNull();
}

test('an owner clears a morning of 10 cards at 375 px, timed (AC-X-279)', async ({ page }) => {
  test.skip(test.info().project.name !== 'mobile', 'timed on the phone only');
  test.setTimeout(300_000);
  const timeZone = daytimeZone();
  await onboardOwner(page, { timeZone });
  await morningShop(page, timeZone);

  const needs = page.getByRole('region', { name: 'Needs your OK' });
  const replan = page.getByRole('article', { name: 'Jess is off: 2 visits to re-plan' });
  const review = needs.getByRole('article', { name: 'Review request' });
  const text = page
    .getByRole('region', { name: 'Texts from clients' })
    .getByTestId('client-text-card');
  const weeks = page.getByRole('region', { name: 'Suggestions' }).getByRole('article');
  // The worker's passes run every 10 s: wait until the morning's cards are all on Home.
  await expect(async () => {
    await page.goto('/');
    for (const card of [replan, review, text]) {
      await expect(card).toBeVisible({ timeout: 2_000 });
    }
    // Jess's and Marco's open weeks, one card each.
    await expect(weeks).toHaveCount(2, { timeout: 2_000 });
  }).toPass({ timeout: 120_000, intervals: [2_000, 5_000] });

  // The board before the owner starts, at 375 px in light and dark: the walkthrough's pictures.
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.screenshot({
      path: test.info().outputPath(`owner-morning-375-${scheme}.png`),
      fullPage: true,
    });
  }
  await page.emulateMedia({ colorScheme: 'light' });

  // 1. The real stack's cards, cleared for real.
  const started = Date.now();
  const clock = new OwnerClock();
  clock.step('Open Home').wait('load');

  clock.step('Day re-plan (2 visits)').read(await words(replan));
  await (await hydrated(replan.getByRole('button', { name: 'Approve all 2' }))).click();
  clock.tap();
  await expect(replan.getByText('Done', { exact: true })).toHaveCount(2);

  clock.step('Client text: reply').read(await words(text));
  await text.getByRole('button', { name: 'Reply' }).click();
  clock.tap();
  await text.getByRole('textbox', { name: 'Your reply to Lena Park' }).fill(REPLY);
  clock.type(REPLY);
  await text.getByRole('button', { name: 'Send reply' }).click();
  clock.tap();
  await expect(text.getByRole('status')).toContainText('Reply to Lena Park goes by text');

  clock.step('Review request').read(await words(review));
  await review.getByRole('button', { name: 'Approve' }).click();
  clock.tap();
  await expect(review.getByRole('button', { name: 'Approve' })).toHaveCount(0);

  clock.step('Open week');
  for (let left = await weeks.count(); left > 0; left -= 1) {
    const week = weeks.first();
    clock.read(await words(week));
    await week.getByRole('button', { name: /^Dismiss( all)?$/u }).click();
    clock.tap();
    await expect(weeks).toHaveCount(left - 1);
  }

  // Home ends with nothing waiting on the owner.
  await page.reload();
  await expect(needs).toContainText('Nothing waiting.');
  await expect(replan.getByRole('button', { name: /Approve all|Move/u })).toHaveCount(0);
  await expect(text.getByRole('button', { name: 'Reply' })).toHaveCount(0);
  await expect(weeks).toHaveCount(0);

  // 2. The cards a model writes, read from the gallery at the same width: read once, one tap.
  const modelCards: [string, string, string][] = [
    ['Release at the cut-off', '/dev/gallery', 'section[aria-labelledby="release"]'],
    [
      'Text read: cancel',
      '/dev/gallery/client-texts',
      '[data-testid="gallery-client-text-cancel-waiting"]',
    ],
    [
      'Text read: move',
      '/dev/gallery/client-texts',
      '[data-testid="gallery-client-text-move-waiting"]',
    ],
    [
      'Answer from shop facts',
      '/dev/gallery/client-texts',
      '[data-testid="gallery-client-text-answer"]',
    ],
    [
      'Quiet-day plan, Send all',
      '/dev/gallery/quiet-week',
      '[data-testid="gallery-quiet-waiting"]',
    ],
  ];
  for (const [name, path, selector] of modelCards) {
    if (new URL(page.url()).pathname !== path) {
      const response = await page.goto(path);
      expect(response?.status(), 'the stack needs PEPPER_GALLERY=1').toBe(200);
    }
    const card = page.locator(selector).getByRole('article').first();
    await expect(card).toBeVisible();
    clock
      .step(name)
      .read(await words(card))
      .tap();
  }

  // eslint-disable-next-line no-console -- the numbers go into the session log and scorecard §12
  console.info(
    clock.report(
      `Owner morning (AC-X-279; target ${formatSeconds(MORNING_TARGET_SECONDS)})`,
      Date.now() - started,
    ),
  );
  for (const step of clock.steps()) {
    expect(step.seconds, `${step.name}: charged`).toBeGreaterThan(0);
  }
  expect(clock.total(), 'the morning by the owner time model, seconds').toBeLessThanOrEqual(
    MORNING_TARGET_SECONDS,
  );
});
