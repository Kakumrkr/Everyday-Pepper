import {
  BookingCalendarStateSchema,
  BookingSchema,
  BookingsResponseSchema,
  CalendarConnectStartSchema,
  MembersResponseSchema,
  SupportCreatedSchema,
  SupportScreenshotSchema,
  SupportSavedReplyListSchema,
  ClientSchema,
  ClientsPageSchema,
  CurrentBusinessResponseSchema,
  ServiceSchema,
  ServicesResponseSchema,
  StaffMemberSchema,
  StaffResponseSchema,
  addDays,
  formatDate,
  fromZoned,
  isoWeekday,
  parseDate,
  toZoned,
} from '@pepper/contracts';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  emailTo,
  enterPassword,
  freshCode,
  hydrated,
  IMPORT_CSV,
  importVisitsFile,
  linkTo,
  makeOperator,
  onboardOwner,
  ownClientAddress,
  PASSWORD,
  pickBusinessType,
  signOut,
  signUp,
  toast,
  unique,
  visitsCsv,
} from './helpers.js';
import { stripeSays } from './payments-helpers.js';
import { newPhone, textTo, typed } from './sms-helpers.js';
import { expectTapTargets } from './tap-targets.js';
import { solidColorPhoto } from '@pepper/storage';

/** Waits until every image `images` finds has loaded (S59.2.3's thumbnails). */
async function loaded(images: Locator): Promise<void> {
  await expect(images.first()).toBeVisible();
  await expect
    .poll(
      () =>
        images.evaluateAll((all) =>
          all.every(
            (img) =>
              (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0,
          ),
        ),
      { timeout: 15_000 },
    )
    .toBe(true);
}

// The signed-in screens on the kit (S41, DESIGN.md D6; AC-X-3): Home, Chat and More (S41), and
// Calendar, Clients and a client's profile (S42, AC-X-8) at 375, 412 and 1280 px in light and
// dark, compared with the committed baselines (Linux, CI's headless shell; a diff fails CI
// unless the PR updates the baseline, ADR-0044). Home, Chat and More are a new owner's, so every
// list shows its empty state; Calendar and Clients have the S39 mockups' shop on a day a week
// ahead (its date, which moves, is masked). Names are the same every run; the email (unique per
// run) is masked. At 375 px each S42 screen also has its tap targets checked (AC-X-6). S42.2 adds
// Services, Team, a staff member's page and the booking sheets (AC-X-9), and at 375 px the open
// sheets' tap targets and their main action at the bottom of the phone, in the sheet's footer.
// S42.3 adds Autonomy, What I know (empty, then with two facts) and Waitlist (empty), and their
// tap targets at 375 px, Autonomy's switch row and dial included (AC-X-10). S43 adds the public
// pages in the shop's own color (the booking page at every step, manage-booking, the offer and
// unsubscribe links), their tap targets and the sticky action at the bottom of a 375 px phone,
// and Autonomy's "Saved" toast in view on that phone (AC-X-11). Dates on them move: masked.
// S43.2 adds the account screens (sign-in and its code step, sign-up, the invite page, create
// business, two-step setup), their tap targets and the main action at the bottom of a 375 px
// phone (AC-X-12); the QR code, key, backup codes and time zone change per run: masked. S44
// adds forgot password (with its field error, and sent), a new password (with its field error),
// a run-out reset link, "Check your inbox" after sign-up and change email (the run's email
// masked), each main action at the bottom of a 375 px phone.
//
// Update the baselines after a deliberate change, on Linux with CI's browser:
//   pnpm --filter @pepper/e2e exec playwright test screens --project=desktop --update-snapshots

const WIDTHS = [375, 412, 1280] as const;
/**
 * Home without the evening wrap (S55, ADR-0058): it shows only from 5 pm in the business's zone,
 * so the shot would depend on when it runs. The gallery shoots it in a fixed state.
 */
async function withoutEveningWrap(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelector('[data-testid="evening-wrap"]')?.remove();
  });
}

/** The import result's undo day, fixed for the shot: the real one is 7 days from today. */
async function fixUndoDay(page: Page): Promise<void> {
  await page.getByTestId('import-undo-until').evaluate((element) => {
    element.textContent = 'Tuesday, November 10';
  });
}

/**
 * A client's yes to texts at fixed dates for the shots (S62 CI): the real ones are the run's own,
 * and their length ("8:05 am" or "10:05 am", "Nov 2" or "Nov 12") decides whether the masked line
 * wraps, so the section's and the sheet's heights moved with the clock. The longest forms.
 */
async function fixConsentMoments(part: Locator): Promise<void> {
  const fixed: [RegExp, string][] = [
    [/^Said yes /, 'Said yes Nov 12, 2026 on your booking page.'],
    [/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d/, 'Wed, Nov 12, 2026, 10:08\u00a0am'],
    // S62.2 (AC-X-78): the opt-in text's moment and state depend on the run's clock and worker.
    [
      /^(Last|Next) text: /,
      'Last text: the welcome text, sent Wed, Nov 12, 10:08\u00a0am. Delivered.',
    ],
  ];
  for (const [pattern, text] of fixed) {
    const element = part.getByText(pattern);
    if ((await element.count()) === 0) continue;
    await element.evaluate((node, value) => {
      node.textContent = value;
    }, text);
  }
}

// CI splits the suite across machines (ci.yml): each test here is a long one of its own, so it
// may go to any shard. Only there: one worker each, so two widths of a test that shares data
// (the team's saved replies) never run side by side.
if (process.env['CI']) test.describe.configure({ mode: 'parallel' });

const SCHEMES = ['light', 'dark'] as const;
const SHOT = { fullPage: true, animations: 'disabled', maxDiffPixelRatio: 0.01 } as const;
/**
 * A part of a screen whose surroundings are shared data (S59.2.2: the team's saved replies):
 * clipped to its box at whole pixels, so where the list puts it doesn't change the image's size.
 */
/** Deletes the team's saved replies titled `title`, so reruns don't fill the list (max 100). */
async function deleteSavedReplies(page: Page, title: string): Promise<void> {
  const listed = SupportSavedReplyListSchema.parse(
    await (await page.request.get('/v1/ops/replies')).json(),
  );
  for (const reply of listed.replies.filter((row) => row.title === title)) {
    const removed = await page.request.delete(`/v1/ops/replies/${reply.id}`, {
      headers: { origin: new URL(page.url()).origin },
    });
    expect(removed.status()).toBe(204);
  }
}

async function partShot(page: Page, part: Locator, name: string): Promise<void> {
  await part.scrollIntoViewIfNeeded();
  const box = await part.boundingBox();
  if (box === null) throw new Error(`${name}: not on the screen`);
  await expect.soft(page).toHaveScreenshot(name, {
    animations: 'disabled',
    maxDiffPixelRatio: 0.01,
    clip: {
      x: Math.floor(box.x),
      y: Math.floor(box.y),
      width: Math.ceil(box.width),
      height: Math.ceil(box.height),
    },
  });
}

// The widths are set here, so one project is enough.
test.beforeEach(async ({ context }) => {
  test.skip(test.info().project.name !== 'desktop', 'the widths are set here: desktop only');
  await ownClientAddress(context);
});

/**
 * Home's briefing in the same state every run, without waiting on the clock (S42). The worker
 * briefs a business on its first pass once its morning hour has passed, so the test fixes the
 * hour away from now: the earliest hour (5 am) once it has passed in the business's zone, so the
 * worker briefs and the test puts the briefing away ("Got it"); before 5 am the latest (11 am),
 * at least six hours off. Then it hands the hour back to the template (7 am, still hours off
 * before 5 am), so the card always says "Every morning at 7:00 am". The hours are the template's
 * range (5–11, `MorningHourSchema`).
 */
async function settleBriefing(page: Page): Promise<void> {
  const { business } = CurrentBusinessResponseSchema.parse(
    await (await page.request.get('/v1/tenant')).json(),
  );
  const [hour = 0] = new Intl.DateTimeFormat('en-US', {
    timeZone: business.timeZone,
    hour: 'numeric',
    hourCycle: 'h23',
  })
    .formatToParts(new Date())
    .filter((part) => part.type === 'hour')
    .map((part) => Number(part.value));
  const briefed = hour >= 5;
  const setHour = async (morningHour: number | null) => {
    const response = await page.request.patch('/v1/feed/settings', {
      data: { morningHour },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  await setHour(briefed ? 5 : 11);

  const card = page.getByTestId('daily-briefing');
  if (briefed) {
    // The worker's next pass (every 10 s in CI and the e2e stack).
    await expect(async () => {
      await page.goto('/');
      await expect(card.getByRole('heading', { name: /^Today: / })).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 60_000, intervals: [2_000, 5_000] });
    await (await hydrated(card.getByRole('button', { name: 'Got it' }))).click();
    await expect(card.getByRole('heading', { name: 'Your daily briefing' })).toBeVisible();
  }
  await setHour(null);
  await page.goto('/');
  await expect(card.getByRole('heading', { name: 'Your daily briefing' })).toBeVisible();
  await expect(card).toContainText('Every morning at 7:00 am');
}

/** The page still, with its fonts, in `colorScheme`. */
async function still(page: Page, colorScheme: (typeof SCHEMES)[number]): Promise<void> {
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
  await page.evaluate(() => document.fonts.ready);
}

/** The S39 mockups' shop on its booking page: three priced services, Dre and Randy, every day. */
async function southsideMenu(page: Page): Promise<string> {
  const { business } = CurrentBusinessResponseSchema.parse(
    await (await page.request.get('/v1/tenant')).json(),
  );
  const menu = [
    { name: 'Haircut', durationMinutes: 30, priceFromCents: 3500 },
    { name: 'Skin fade', durationMinutes: 45, priceFromCents: 4500 },
    { name: 'Beard trim', durationMinutes: 15, priceFromCents: 2000 },
  ];
  const services: string[] = [];
  for (const service of menu)
    services.push((await post(page, '/v1/services', service, ServiceSchema)).id);
  for (const displayName of ['Dre', 'Randy']) {
    const member = await post(
      page,
      '/v1/staff',
      { displayName, serviceIds: services },
      StaffMemberSchema,
    );
    const hours = await page.request.put(`/v1/staff/${member.id}/hours`, {
      data: {
        intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          start: '09:00',
          end: '18:00',
        })),
      },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(hours.ok(), await hours.text()).toBe(true);
  }
  const color = await page.request.put('/v1/tenant/booking-page', {
    // A day's notice, no fees (no payments here): the pages show Pepper's sentence (S67.2).
    data: {
      brandColor: '#145a55',
      cancellationFees: { lateCancel: { kind: 'none' }, noShow: { kind: 'none' } },
    },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(color.ok(), await color.text()).toBe(true);
  return business.slug;
}

/** The sticky bar's main action: at the bottom of the phone, within thumb reach (D3). */
async function expectStickyAtTheBottom(page: Page, name: string): Promise<void> {
  const box = await page.getByRole('button', { name, exact: true }).boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect(box, `${name} on the page`).not.toBeNull();
  if (box === null) return;
  expect(box.y + box.height, `${name} near the bottom`).toBeGreaterThan(height - 120);
  expect(box.y + box.height, `${name} on the screen`).toBeLessThanOrEqual(height);
}

// "Wed, Oct 29, 9:00 AM" and "Wed, Oct 29": dates that move with the run.
const DATED = /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}/;

// A well-formed invite token (the page checks it only once the visitor is signed in).
const SOME_INVITE = 'q1W2e3R4t5Y6u7I8o9P0a_S-d1F2g3H4j5K6l7Z8x9C';

for (const width of WIDTHS) {
  test(`The account screens at ${String(width)} px, light and dark`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    const phone = width === 375;
    const shots = async (name: string, mask: ReturnType<Page['locator']>[] = []) => {
      if (phone) {
        await expectTapTargets(page, `the ${name} screen`);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(wide, `${name} scrolls sideways`).toBeLessThanOrEqual(width);
      }
      for (const scheme of SCHEMES) {
        await still(page, scheme);
        await expect
          .soft(page)
          .toHaveScreenshot(`${name}-${String(width)}-${scheme}.png`, { ...SHOT, mask });
      }
      await page.emulateMedia({ colorScheme: 'light' });
    };

    await page.goto('/sign-in');
    await hydrated(page.getByRole('button', { name: 'Sign in' }));
    if (phone) await expectStickyAtTheBottom(page, 'Sign in');
    await shots('auth-sign-in');

    await page.goto('/sign-up');
    await hydrated(page.getByRole('button', { name: 'Create account' }));
    if (phone) await expectStickyAtTheBottom(page, 'Create account');
    await shots('auth-sign-up');

    // S44: password reset, each field's error under it and the main action at the bottom.
    await page.goto('/forgot-password');
    await (await hydrated(page.getByRole('button', { name: 'Send me a link' }))).click();
    await expect(page.getByLabel('Email')).toHaveAccessibleDescription(
      'Enter the email you sign in with.',
    );
    if (phone) await expectStickyAtTheBottom(page, 'Send me a link');
    await shots('auth-forgot');
    await page.getByLabel('Email').fill('ana.reyes@example.test');
    await page.getByRole('button', { name: 'Send me a link' }).click();
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
    await shots('auth-forgot-sent');

    await page.goto('/reset-password?token=some-reset-token');
    await (await hydrated(page.getByRole('button', { name: 'Save new password' }))).click();
    await expect(page.getByLabel('New password')).toHaveAccessibleDescription(
      /Use a password of at least 10 characters/,
    );
    if (phone) await expectStickyAtTheBottom(page, 'Save new password');
    await shots('auth-reset');
    await page.goto('/reset-password?error=INVALID_TOKEN');
    await expect(page.getByRole('heading', { name: 'This link has run out' })).toBeVisible();
    await shots('auth-reset-expired');

    await page.goto('/invite');
    await expect(page.getByRole('alert').filter({ hasText: 'incomplete' })).toBeVisible();
    await shots('auth-invite-broken');
    // A new page load: a hash change alone doesn't open the page again.
    await page.goto('about:blank');
    await page.goto(`/invite#${SOME_INVITE}`);
    await expect(page.getByRole('heading', { name: /invited to join/ })).toBeVisible();
    await shots('auth-invite');

    // The same length every run, so the masked address wraps the lead the same way.
    const email = `${unique('owner').replace(/\D/g, '').padStart(24, '0').slice(-24)}@example.test`;
    await signUp(page, email, { confirm: false });
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible({
      timeout: 20_000,
    });
    if (phone) await expectStickyAtTheBottom(page, 'Send the link again');
    await shots('auth-check-inbox', [page.getByText(email, { exact: true })]);
    await page.goto(await linkTo(email, 'Confirm your email for Pepper'));
    await expect(page).toHaveURL(/\/onboarding\/business$/, { timeout: 20_000 });
    await hydrated(page.getByRole('button', { name: 'Create business' }));
    if (phone) await expectStickyAtTheBottom(page, 'Create business');
    await shots('auth-business', [page.getByLabel('Time zone')]);

    await pickBusinessType(page, 'Barbershop');
    await page.getByLabel('Business name').fill('Southside Cuts');
    await page.getByLabel('Booking link').fill(unique('shop'));
    await page.getByRole('button', { name: 'Create business' }).click();
    await expect(page).toHaveURL(/\/security\/two-factor$/, { timeout: 30_000 });
    await hydrated(page.getByRole('button', { name: 'Continue' }));
    if (phone) await expectStickyAtTheBottom(page, 'Continue');
    await shots('auth-two-factor');

    await page.getByLabel('Confirm your password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Continue' }).click();
    const qr = page.getByRole('img', { name: /QR code/ });
    await expect(qr).toBeVisible();
    if (phone) await expectStickyAtTheBottom(page, 'Turn on two-step verification');
    const secret = page.getByTestId('totp-secret');
    await shots('auth-two-factor-codes', [qr, secret, page.getByTestId('backup-codes')]);

    const used = new Set<string>();
    const key = ((await secret.textContent()) ?? '').replace(/\s/g, '');
    await page.getByLabel('Enter the 6-digit code').fill(await freshCode(key, used));
    await page.getByRole('button', { name: 'Turn on two-step verification' }).click();
    await expect(page).toHaveURL(/\/$/);
    await signOut(page);
    await enterPassword(page, email);
    await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible();
    if (phone) await expectStickyAtTheBottom(page, 'Verify');
    await shots('auth-sign-in-code');

    await page.getByLabel('Code').fill(await freshCode(key, used));
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.goto('/account/email');
    await (await hydrated(page.getByRole('button', { name: 'Send the link' }))).click();
    await expect(page.getByLabel('New email')).toHaveAccessibleDescription(
      'Enter the new email you want to sign in with.',
    );
    if (phone) await expectStickyAtTheBottom(page, 'Send the link');
    await shots('auth-change-email', [page.getByText(email, { exact: true })]);
  });
}

for (const width of WIDTHS) {
  test(`The public pages at ${String(width)} px, light and dark`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const slug = await southsideMenu(page);
    const phone = width === 375;
    const shots = async (name: string, mask: ReturnType<Page['locator']>[] = []) => {
      if (phone) {
        await expectTapTargets(page, `the booking page: ${name}`);
        // D12: nothing scrolls sideways (the day strip once widened the whole page).
        const wide = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(wide, `${name} scrolls sideways`).toBeLessThanOrEqual(width);
      }
      // The client's address (its length follows the worker's process id) and the visit's day
      // as fixed text before the mask: a mask is as wide as its text, so a longer one rewrapped
      // "…, with a link" and failed the shot on CI (S66.2).
      await page.getByText(/^ana-\d+-\d+-\d+@example\.test$/).evaluateAll((elements) => {
        for (const element of elements) element.textContent = 'ana@example.test';
      });
      await page.getByText(DATED).evaluateAll((elements) => {
        for (const element of elements) element.textContent = 'Thu, Dec 4, 9:00 AM';
      });
      for (const scheme of SCHEMES) {
        await still(page, scheme);
        await expect
          .soft(page)
          .toHaveScreenshot(`${name}-${String(width)}-${scheme}.png`, { ...SHOT, mask });
      }
      await page.emulateMedia({ colorScheme: 'light' });
    };

    await page.goto(`/book/${slug}`);
    await expect(page.getByRole('heading', { name: 'Book a visit' })).toBeVisible();
    await hydrated(page.getByRole('button', { name: /^Skin fade/ }));
    await shots('book-services');

    await page.getByRole('button', { name: /^Skin fade/ }).click();
    await expect(page.getByRole('heading', { name: 'Who would you like?' })).toBeVisible();
    await shots('book-staff');

    await page.getByRole('button', { name: /^Anyone available/ }).click();
    // Tomorrow: a whole working day, the same times every run.
    await page.getByRole('group', { name: 'Day' }).getByRole('button').nth(1).click();
    const times = page.getByTestId('free-times');
    await expect(times.getByRole('button').first()).toBeVisible();
    await shots('book-time', [
      page.getByRole('group', { name: 'Day' }),
      page.getByRole('heading', { name: /^Times on / }),
    ]);

    await times.getByRole('button').first().click();
    await expect(page.getByRole('heading', { name: 'Your details' })).toBeVisible();
    if (phone) await expectStickyAtTheBottom(page, 'Send my code');
    await shots('book-details', [page.getByText(DATED)]);

    const email = `${unique('ana')}@example.test`;
    await page.getByLabel('Full name').fill('Ana Ruiz');
    await page.getByLabel('Email').fill(email);
    // S61.2 (AC-X-64): with a phone, the SMS box, unticked until the client ticks it.
    await page.getByLabel('Phone (optional)').fill('(555) 234-5678');
    await page.getByRole('checkbox', { name: /^Text me appointment/ }).check();
    await shots('book-details-sms', [page.getByText(DATED), page.getByText(email)]);
    await page.getByRole('button', { name: 'Send my code' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    if (phone) await expectStickyAtTheBottom(page, 'Confirm booking');
    await shots('book-code', [page.getByText(DATED), page.getByText(email)]);

    const code = /^ {4}(\d{6})$/m.exec(await emailTo(email, 'is your code'))?.[1] ?? '';
    await page.getByLabel('Code').fill(code);
    await page.getByRole('button', { name: 'Confirm booking' }).click();
    await expect(page.getByRole('heading', { name: 'You’re booked, Ana' })).toBeVisible();
    await shots('book-done', [page.getByText(DATED), page.getByText(email)]);

    await page.getByRole('link', { name: 'Reschedule or cancel' }).click();
    await expect(page.getByTestId('booking-status')).toHaveText('Booked');
    await hydrated(page.getByRole('button', { name: 'Reschedule' }));
    await shots('book-manage', [page.getByText(DATED)]);

    // A link opened without its secret, and an unsubscribe link that isn't valid.
    await page.goto(`/book/${slug}/offer`);
    await expect(page.getByText('This link is incomplete. Open it from your email.')).toBeVisible();
    await shots('book-offer-broken');
    await page.goto('/unsubscribe/not-a-real-token');
    await expect(
      page.getByText('This unsubscribe link isn’t valid.', { exact: false }),
    ).toBeVisible();
    await shots('unsubscribe-invalid');

    // S61.2 (AC-X-66): Ana's profile with her yes to texts, and the words she agreed to.
    const ana = ClientsPageSchema.parse(
      await (await page.request.get('/v1/clients?search=Ana')).json(),
    ).clients.find((each) => each.email === email);
    await page.goto(`/clients/${ana?.id ?? ''}`);
    const texts = page.getByTestId('client-texts');
    await expect(texts.getByText(/^Said yes /)).toBeVisible();
    // S62.2 (AC-X-78): her opt-in text is queued with the booking, so the line is there.
    await expect(texts.getByTestId('client-last-text')).toContainText('the welcome text');
    // The section and the sheet alone: the profile around them shows the test's unique email,
    // whose length (and so its wrapping at 375 px) differs from run to run.
    if (phone) await expectTapTargets(page, 'a profile with texts on');
    await fixConsentMoments(texts);
    for (const scheme of SCHEMES) {
      await still(page, scheme);
      await expect.soft(texts).toHaveScreenshot(`client-texts-${String(width)}-${scheme}.png`, {
        animations: 'disabled',
        maxDiffPixelRatio: SHOT.maxDiffPixelRatio,
        mask: [texts.getByText(/^Said yes /)],
      });
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await (await hydrated(texts.getByRole('button', { name: 'What they agreed to' }))).click();
    const record = page.getByRole('dialog', { name: 'What Ana Ruiz agreed to' });
    await expect(record.getByRole('blockquote')).toBeVisible();
    await fixConsentMoments(record);
    for (const scheme of SCHEMES) {
      await still(page, scheme);
      await expect
        .soft(record)
        .toHaveScreenshot(`client-texts-record-${String(width)}-${scheme}.png`, {
          animations: 'disabled',
          maxDiffPixelRatio: SHOT.maxDiffPixelRatio,
          mask: [record.getByText(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d/)],
        });
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await page.keyboard.press('Escape');

    // S47.2 (AC-W8-12): the page with its logo, cover and three photos of the work.
    const origin = new URL(page.url()).origin;
    const add = async (kind: string, body: Buffer, type: string) => {
      const answer = await page.request.post(`/v1/tenant/photos?kind=${kind}`, {
        headers: { 'content-type': type, origin },
        data: body,
      });
      expect(answer.status()).toBe(201);
    };
    await add('logo', await solidColorPhoto(400, 400, 'png', { r: 34, g: 34, b: 34 }), 'image/png');
    await add(
      'cover',
      await solidColorPhoto(1600, 900, 'jpeg', { r: 132, g: 92, b: 64 }),
      'image/jpeg',
    );
    for (const color of [
      { r: 96, g: 64, b: 52 },
      { r: 150, g: 120, b: 96 },
      { r: 70, g: 58, b: 74 },
    ]) {
      await add('gallery', await solidColorPhoto(900, 900, 'jpeg', color), 'image/jpeg');
    }
    await page.goto(`/book/${slug}`);
    await expect(page.getByTestId('work-gallery').getByRole('img')).toHaveCount(3);
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.images].every((img) => img.complete && img.naturalWidth > 0),
        ),
      )
      .toBe(true);
    await shots('book-photos');
  });

  test(`Home, Activity, Chat, More, Your data and deleting at ${String(width)} px, light and dark`, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    await settleBriefing(page);

    for (const scheme of SCHEMES) {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'To-dos' })).toBeVisible();
      await still(page, scheme);
      // A new business has no visits yet, so the board is quiet (S52, AC-W4-5).
      await expect(page.getByTestId('feed-quiet')).toBeVisible();
      // Nothing done yet, so no week card (AC-W4-13).
      await expect(page.getByTestId('week-proof')).toHaveCount(0);
      await withoutEveningWrap(page);
      await expect.soft(page).toHaveScreenshot(`home-${String(width)}-${scheme}.png`, SHOT);

      // Activity (S52, AC-W7-4): nothing done yet says what will be listed.
      await page.goto('/activity');
      await expect(page.getByTestId('activity-empty')).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`activity-${String(width)}-${scheme}.png`, SHOT);

      await page.goto('/chat');
      await expect(page.getByRole('group', { name: 'Try asking' })).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`chat-${String(width)}-${scheme}.png`, SHOT);

      await page.goto('/more');
      await expect(page.getByRole('region', { name: 'Account' })).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`more-${String(width)}-${scheme}.png`, {
        ...SHOT,
        mask: [page.getByText(/@example\.test$/)],
      });

      // Texts and reminders (S62.2, AC-X-77): the switches, the same-day lead, the night rule.
      await page.goto('/more/texts');
      await hydrated(page.getByRole('switch', { name: 'On the day' }));
      // An owner's own "Cards to your phone" (S63.2), with no number yet.
      await expect(page.getByTestId('my-number')).toHaveText('None yet');
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`more-texts-${String(width)}-${scheme}.png`, SHOT);

      // Your data (S51, ADR-0053): what the export holds and its one action.
      await page.goto('/more/data');
      await expect(page.getByRole('heading', { name: 'Your data', level: 1 })).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`your-data-${String(width)}-${scheme}.png`, SHOT);

      // Delete business and Delete account (S51.2, ADR-0054): the download first, the name or
      // the password, one danger action. The account's email is masked (it is unique per run).
      await page.goto('/more/data/delete');
      await expect(
        page.getByRole('heading', { name: 'Delete Southside Cuts', level: 1 }),
      ).toBeVisible();
      await still(page, scheme);
      await expect
        .soft(page)
        .toHaveScreenshot(`delete-business-${String(width)}-${scheme}.png`, SHOT);

      await page.goto('/account/delete');
      await expect(
        page.getByRole('heading', { name: 'Delete your account', level: 1 }),
      ).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`delete-account-${String(width)}-${scheme}.png`, {
        ...SHOT,
        mask: [page.getByText(/@example\.test/)],
      });
    }
  });
}

/** Masked dates as one full-width line each, so their text's length never moves the layout. */
const DATE_LINES_FIXED = `[data-testid="booking-when"], [data-testid="calendar-day"] {
  display: block !important; width: 100% !important; white-space: nowrap !important;
  overflow: hidden !important;
}`;

/** Calls the api as the signed-in browser (the app's own origin, as the api requires). */
async function post<T>(
  page: Page,
  path: string,
  body: object,
  schema: { parse: (value: unknown) => T },
): Promise<T> {
  const response = await page.request.post(path, {
    data: body,
    headers: { origin: new URL(page.url()).origin },
  });
  expect(response.status(), `${path}: ${await response.text()}`).toBe(201);
  return schema.parse(await response.json());
}

/** Southside Cuts' day a week ahead (the S39 mockups): Dre and Randy at work 9–6, four bookings. */
async function southsideDay(
  page: Page,
): Promise<{ date: string; marcus: string; audy: string; dre: string }> {
  const { business } = CurrentBusinessResponseSchema.parse(
    await (await page.request.get('/v1/tenant')).json(),
  );
  const day = addDays(toZoned(business.timeZone, Date.now()), 7);
  const at = (minute: number) => new Date(fromZoned(business.timeZone, day, minute)).toISOString();
  const fade = await post(
    page,
    '/v1/services',
    { name: 'Skin fade', durationMinutes: 45 },
    ServiceSchema,
  );
  const beard = await post(
    page,
    '/v1/services',
    { name: 'Beard trim', durationMinutes: 30 },
    ServiceSchema,
  );
  const services = [fade.id, beard.id];
  const dre = await post(
    page,
    '/v1/staff',
    { displayName: 'Dre', serviceIds: services },
    StaffMemberSchema,
  );
  const randy = await post(
    page,
    '/v1/staff',
    { displayName: 'Randy', serviceIds: services },
    StaffMemberSchema,
  );
  for (const member of [dre, randy]) {
    const hours = await page.request.put(`/v1/staff/${member.id}/hours`, {
      data: {
        intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          start: '09:00',
          end: '18:00',
        })),
      },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(hours.ok(), await hours.text()).toBe(true);
  }
  const marcus = await post(
    page,
    '/v1/clients',
    { name: 'Marcus Bell', email: 'marcus@example.test', phone: '+15550104411' },
    ClientSchema,
  );
  const jay = await post(
    page,
    '/v1/clients',
    { name: 'Jay Ortiz', phone: '+15550107720' },
    ClientSchema,
  );
  const audy = await post(page, '/v1/clients', { name: 'Audy Kim' }, ClientSchema);
  const bookings = [
    { client: marcus.id, service: fade.id, staff: dre.id, minute: 9 * 60 + 30 },
    { client: jay.id, service: beard.id, staff: dre.id, minute: 11 * 60 },
    { client: audy.id, service: fade.id, staff: randy.id, minute: 10 * 60 },
    { client: jay.id, service: fade.id, staff: randy.id, minute: 14 * 60 },
  ];
  for (const booking of bookings) {
    await post(
      page,
      '/v1/bookings',
      {
        clientId: booking.client,
        serviceId: booking.service,
        staffMemberId: booking.staff,
        startsAt: at(booking.minute),
      },
      { parse: (body: unknown) => body },
    );
  }
  return { date: formatDate(day), marcus: marcus.id, audy: audy.id, dre: dre.id };
}

/**
 * Dre's week for the week view's pictures (S69): a Wednesday at least a week ahead, so the same
 * weekdays hold the same visits whatever day the test runs; Dre works Tuesday to Saturday, 9 to
 * 6 (Sunday and Monday shaded off). Returns the Wednesday.
 */
async function southsideWeek(page: Page): Promise<string> {
  const { business } = CurrentBusinessResponseSchema.parse(
    await (await page.request.get('/v1/tenant')).json(),
  );
  let wednesday = addDays(toZoned(business.timeZone, Date.now()), 7);
  while (isoWeekday(wednesday) !== 3) wednesday = addDays(wednesday, 1);
  const at = (days: number, minute: number) =>
    new Date(fromZoned(business.timeZone, addDays(wednesday, days), minute)).toISOString();
  const fade = await post(
    page,
    '/v1/services',
    { name: 'Skin fade', durationMinutes: 45 },
    ServiceSchema,
  );
  const beard = await post(
    page,
    '/v1/services',
    { name: 'Beard trim', durationMinutes: 30 },
    ServiceSchema,
  );
  const services = [fade.id, beard.id];
  const dre = await post(
    page,
    '/v1/staff',
    { displayName: 'Dre', serviceIds: services },
    StaffMemberSchema,
  );
  await post(page, '/v1/staff', { displayName: 'Randy', serviceIds: services }, StaffMemberSchema);
  const hours = await page.request.put(`/v1/staff/${dre.id}/hours`, {
    data: {
      intervals: [2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '09:00', end: '18:00' })),
    },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(hours.ok(), await hours.text()).toBe(true);
  const marcus = await post(page, '/v1/clients', { name: 'Marcus Bell' }, ClientSchema);
  const jay = await post(page, '/v1/clients', { name: 'Jay Ortiz' }, ClientSchema);
  const audy = await post(page, '/v1/clients', { name: 'Audy Kim' }, ClientSchema);
  const bookings = [
    { client: marcus.id, service: fade.id, at: at(0, 9 * 60 + 30) },
    { client: jay.id, service: beard.id, at: at(0, 11 * 60) },
    { client: audy.id, service: fade.id, at: at(2, 10 * 60) },
    { client: marcus.id, service: beard.id, at: at(3, 13 * 60) },
  ];
  for (const booking of bookings) {
    await post(
      page,
      '/v1/bookings',
      {
        clientId: booking.client,
        serviceId: booking.service,
        staffMemberId: dre.id,
        startsAt: booking.at,
        notifyClient: false,
      },
      { parse: (body: unknown) => body },
    );
  }
  return formatDate(wednesday);
}

for (const width of WIDTHS) {
  test(`The week view at ${String(width)} px, light and dark`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const date = await southsideWeek(page);
    const days = ['7', '8', '9', '10', '11', '12', '13'];
    // The week's dates move with the clock: fixed words in their place (AC-X-151).
    const fixDates = async () => {
      await fixedText(page.getByTestId('calendar-week'), 'Dec 7 – 13 · Dre');
      const headings = page.getByTestId('week-day').locator('h2 > span:last-child');
      await expect(headings).toHaveCount(7);
      for (const [index, day] of days.entries()) await fixedText(headings.nth(index), day);
    };
    for (const scheme of SCHEMES) {
      await page.goto(`/calendar?date=${date}&view=week`);
      await expect(page.getByTestId('booking-block')).toHaveCount(4);
      await fixDates();
      await still(page, scheme);
      await expect
        .soft(page)
        .toHaveScreenshot(`calendar-week-${String(width)}-${scheme}.png`, SHOT);
      if (width <= 375 && scheme === 'light') await expectTapTargets(page, 'the week view');

      // A drag over Jay's visit: the block says where it would land and that it's taken.
      const block = page.getByRole('button', { name: /^9:30\s?–\s?10:15\sAM/ });
      await (await hydrated(block)).scrollIntoViewIfNeeded();
      const box = await block.boundingBox();
      if (box === null) throw new Error('No block');
      await page.mouse.move(box.x + box.width / 2, box.y + 10);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + 16, { steps: 2 });
      await page.mouse.move(box.x + box.width / 2, box.y + 10 + 88 * 1.5, { steps: 8 });
      await expect(page.getByTestId('drag-ghost')).toHaveAttribute('data-problem', 'taken');
      await fixDates();
      await expect
        .soft(page)
        .toHaveScreenshot(`calendar-week-drag-${String(width)}-${scheme}.png`, {
          ...SHOT,
          fullPage: false,
        });
      await page.keyboard.press('Escape');
      await page.mouse.up();
    }
  });
}

/**
 * The owner's own week as Dre for My week's pictures (S72.2): Marcus every week for 4 from a
 * Wednesday at least a week ahead, and the week after it shown, so Marcus is "2/4"; Jay and Audy
 * once that week; Dre works Tuesday to Saturday, 9 to 6. Returns the shown week's Wednesday.
 */
async function ownWeek(page: Page): Promise<string> {
  const { business } = CurrentBusinessResponseSchema.parse(
    await (await page.request.get('/v1/tenant')).json(),
  );
  let wednesday = addDays(toZoned(business.timeZone, Date.now()), 7);
  while (isoWeekday(wednesday) !== 3) wednesday = addDays(wednesday, 1);
  const at = (days: number, minute: number) =>
    new Date(fromZoned(business.timeZone, addDays(wednesday, days), minute)).toISOString();
  const fade = await post(
    page,
    '/v1/services',
    { name: 'Skin fade', durationMinutes: 45 },
    ServiceSchema,
  );
  const members = MembersResponseSchema.parse(
    await (await page.request.get('/v1/members')).json(),
  ).members;
  const dre = await post(
    page,
    '/v1/staff',
    {
      displayName: 'Dre',
      serviceIds: [fade.id],
      userId: members.find((m) => m.role === 'owner')?.userId,
    },
    StaffMemberSchema,
  );
  const hours = await page.request.put(`/v1/staff/${dre.id}/hours`, {
    data: {
      intervals: [2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '09:00', end: '18:00' })),
    },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(hours.ok(), await hours.text()).toBe(true);
  const marcus = await post(page, '/v1/clients', { name: 'Marcus Bell' }, ClientSchema);
  const jay = await post(page, '/v1/clients', { name: 'Jay Ortiz' }, ClientSchema);
  const audy = await post(page, '/v1/clients', { name: 'Audy Kim' }, ClientSchema);
  await post(
    page,
    '/v1/bookings/series',
    {
      clientId: marcus.id,
      serviceId: fade.id,
      staffMemberId: dre.id,
      everyWeeks: 1,
      startsAts: [0, 7, 14, 21].map((days) => at(days, 9 * 60 + 30)),
      notifyClient: false,
    },
    { parse: (body: unknown) => body },
  );
  for (const booking of [
    { client: jay.id, at: at(7, 11 * 60) },
    { client: audy.id, at: at(9, 10 * 60) },
  ]) {
    await post(
      page,
      '/v1/bookings',
      {
        clientId: booking.client,
        serviceId: fade.id,
        staffMemberId: dre.id,
        startsAt: booking.at,
        notifyClient: false,
      },
      { parse: (body: unknown) => body },
    );
  }
  return formatDate(addDays(wednesday, 7));
}

for (const width of WIDTHS) {
  test(`My week at ${String(width)} px, light and dark (S72.2)`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const date = await ownWeek(page);
    for (const scheme of SCHEMES) {
      await page.goto(`/calendar?date=${date}&view=my-week`);
      await expect(page.getByTestId('booking-block')).toHaveCount(3);
      await expect(page.getByTestId('booking-visit-number')).toHaveText('2/4');
      await expect(page.getByTestId('my-week-summary')).toHaveText(
        '3 visits · 2 h 15 booked · Mon, Sun off',
      );
      // The week's dates move with the clock: fixed words in their place.
      await fixedText(page.getByTestId('calendar-week'), 'Dec 14 – 20');
      const headings = page.getByTestId('my-week-day').locator('h2 > a');
      await expect(headings).toHaveCount(7);
      for (const [index, day] of ['14', '15', '16', '17', '18', '19', '20'].entries()) {
        const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][index] ?? '';
        await fixedText(headings.nth(index), `${weekday} ${day}`);
      }
      await still(page, scheme);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(wide, 'My week scrolls sideways').toBeLessThanOrEqual(width);
      await expect.soft(page).toHaveScreenshot(`my-week-${String(width)}-${scheme}.png`, SHOT);
      if (width <= 375 && scheme === 'light') await expectTapTargets(page, 'My week');
    }
  });
}

test('A Google busy time on the week view at 375 px, light and dark (S70 top-up)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 375, height: 900 });
  await onboardOwner(page, { business: 'Southside Cuts' });
  // The owner takes bookings as Dre and connects their Google Calendar (the sandbox: one busy
  // hour a day). Only the block is photographed: its hour moves with the clock and the season.
  const members = MembersResponseSchema.parse(
    await (await page.request.get('/v1/members')).json(),
  ).members;
  const dre = await post(
    page,
    '/v1/staff',
    { displayName: 'Dre', userId: members.find((m) => m.role === 'owner')?.userId },
    StaffMemberSchema,
  );
  const origin = { origin: new URL(page.url()).origin };
  const connect = await page.request.post('/v1/calendar/google/connect', { headers: origin });
  expect(connect.status(), await connect.text()).toBe(200);
  const back = new URL(CalendarConnectStartSchema.parse(await connect.json()).url);
  const done = await page.request.post('/v1/calendar/google/callback', {
    data: { code: back.searchParams.get('code'), state: back.searchParams.get('state') },
    headers: origin,
  });
  expect(done.status(), await done.text()).toBe(200);
  const tenant = CurrentBusinessResponseSchema.parse(
    await (await page.request.get('/v1/tenant')).json(),
  );
  // Tomorrow, unless it is a Sunday: the week's last column has no right border, so its block is
  // a pixel wider than the baseline's (S81b found it on a Saturday); then Monday, a first column.
  const tomorrow = addDays(toZoned(tenant.business.timeZone, Date.now()), 1);
  const day = isoWeekday(tomorrow) === 7 ? addDays(tomorrow, 1) : tomorrow;
  for (const scheme of SCHEMES) {
    await page.goto(`/calendar?date=${formatDate(day)}&view=week&staff=${dre.id}`);
    const block = page
      .locator(`[data-testid="week-day"][data-date="${formatDate(day)}"]`)
      .getByTestId('google-busy');
    await expect(block).toHaveCount(1);
    // Mid-screen, clear of the phone's fixed tabs: the header's height (S72.2's My week) and the
    // clock's hour move the block, and the tabs would cover it near the bottom.
    await block.evaluate((element) => {
      element.scrollIntoView({ block: 'center' });
    });
    await still(page, scheme);
    await partShot(page, block, `calendar-week-google-busy-375-${scheme}.png`);
  }
});

for (const width of WIDTHS) {
  test(`Cards to your phone at ${String(width)} px, light and dark`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const phone = width <= 375;
    for (const scheme of SCHEMES) {
      // Cards to your phone (S63.2, AC-X-88/89): the number sheet's code step, then the number
      // checked and "Text me cards" on. A number of its own each time, masked.
      await page.goto('/more/texts');
      const cards = page.getByTestId('card-texts');
      await (
        await hydrated(cards.getByRole('button', { name: /^(Add your number|Change number)$/ }))
      ).click();
      const number = newPhone();
      const sheet = page.getByRole('dialog', { name: 'Your mobile number' });
      await sheet.getByLabel('Number', { exact: true }).fill(typed(number));
      await sheet.getByRole('button', { name: 'Text me a code' }).click();
      const codeStep = page.getByRole('dialog', { name: 'Type the code' });
      await expect(codeStep.getByLabel('6-digit code')).toBeVisible();
      // The pointer off the sheet: it rests where "Text me a code" was, over another button.
      await page.mouse.move(0, 0);
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`more-texts-code-${String(width)}-${scheme}.png`, {
        ...SHOT,
        fullPage: false,
        mask: [codeStep.getByText(/^I texted a code to/)],
      });
      if (phone) await expectTapTargets(page, 'the number sheet');
      const code =
        /your code is (\d{6})\./.exec(await textTo(page, number, /your code is \d{6}/))?.[1] ?? '';
      await codeStep.getByLabel('6-digit code').fill(code);
      await codeStep.getByRole('button', { name: 'Check the code' }).click();
      await expect(codeStep).toHaveCount(0);
      // A new number turns cards off (ADR-0066 §1): on again for the picture.
      const textCards = cards.getByRole('switch', { name: 'Text me cards' });
      await expect(textCards).not.toBeChecked();
      await textCards.click();
      await expect(textCards).toBeChecked();
      await expect(toast(page)).toHaveCount(0, { timeout: 20_000 });
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`more-texts-cards-${String(width)}-${scheme}.png`, {
        ...SHOT,
        mask: [cards.getByTestId('my-number')],
      });
      if (phone) await expectTapTargets(page, 'Texts and reminders with cards on');
    }
  });
}

for (const width of WIDTHS) {
  test(`Payments at ${String(width)} px, light and dark`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const phone = width <= 375;
    // More → Payments (S65.2, AC-X-106…109): not connected, then Stripe needing a photo ID by a
    // day (masked: it moves with the clock), then ready.
    const shots = async (name: string, mask: Locator[] = []): Promise<void> => {
      for (const scheme of SCHEMES) {
        await page.goto('/more/payments');
        await expect(page.getByTestId('payments-status')).toBeVisible();
        // A masked date line kept to one full-width line: its length moves with the day, and a
        // longer one rewrapped and moved everything under it (S71's close, a 1280 px run).
        for (const line of mask) {
          await line.evaluateAll((elements) => {
            for (const element of elements) {
              if (!(element instanceof HTMLElement)) continue;
              Object.assign(element.style, {
                display: 'block',
                width: '100%',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
              });
            }
          });
        }
        await still(page, scheme);
        await expect
          .soft(page)
          .toHaveScreenshot(`${name}-${String(width)}-${scheme}.png`, { ...SHOT, mask });
        if (phone) await expectTapTargets(page, name);
      }
    };
    await shots('more-payments');

    await page.goto('/more/payments');
    await (await hydrated(page.getByRole('button', { name: 'Connect with Stripe' }))).click();
    await expect(toast(page)).toContainText('You haven’t finished with Stripe yet.');
    await stripeSays(page, 'action_needed');
    await shots('more-payments-needs', [
      page.getByText(/^Send it by /),
      page.getByText(/^By [A-Z][a-z]{2} \d{1,2}$/),
    ]);

    await stripeSays(page, 'ready');
    await shots('more-payments-ready');
  });
}

for (const width of WIDTHS) {
  test(`Google Calendar on screen at ${String(width)} px, light and dark (S70.2)`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const phone = width <= 375;
    // More → Calendar (AC-X-160…163): not connected, connected through the sandbox's "Google",
    // then needing to reconnect with Home's card. The owner takes bookings as Dre.
    const members = MembersResponseSchema.parse(
      await (await page.request.get('/v1/members')).json(),
    ).members;
    const fade = await post(
      page,
      '/v1/services',
      { name: 'Skin fade', durationMinutes: 45 },
      ServiceSchema,
    );
    const dre = await post(
      page,
      '/v1/staff',
      {
        displayName: 'Dre',
        serviceIds: [fade.id],
        userId: members.find((m) => m.role === 'owner')?.userId,
      },
      StaffMemberSchema,
    );
    // The last read moves with the clock ("Read just now", "Read 1 min ago"): masked.
    const shots = async (name: string): Promise<void> => {
      for (const scheme of SCHEMES) {
        await page.goto('/more/calendar');
        await expect(page.getByTestId('calendar-status')).toBeVisible();
        await still(page, scheme);
        await expect.soft(page).toHaveScreenshot(`${name}-${String(width)}-${scheme}.png`, {
          ...SHOT,
          mask: [page.getByText(/ · Read /)],
        });
        if (phone) await expectTapTargets(page, name);
      }
    };
    await shots('more-calendar');

    await page.goto('/more/calendar');
    await (await hydrated(page.getByRole('button', { name: 'Connect Google Calendar' }))).click();
    await expect(page.getByRole('status').filter({ hasText: 'Connected.' })).toBeVisible();
    await shots('more-calendar-connected');

    // A booking written to Google Calendar says so on its sheet (S71 top-up, AC-X-173).
    const origin = { origin: new URL(page.url()).origin };
    const { timeZone } = CurrentBusinessResponseSchema.parse(
      await (await page.request.get('/v1/tenant')).json(),
    ).business;
    const everyDay = await page.request.put(`/v1/staff/${dre.id}/hours`, {
      data: {
        intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          start: '08:00',
          end: '20:00',
        })),
      },
      headers: origin,
    });
    expect(everyDay.ok(), await everyDay.text()).toBe(true);
    const marcus = await post(page, '/v1/clients', { name: 'Marcus Bell' }, ClientSchema);
    const day = addDays(toZoned(timeZone, Date.now()), 7);
    const booked = BookingSchema.parse(
      await post(
        page,
        '/v1/bookings',
        {
          clientId: marcus.id,
          serviceId: fade.id,
          staffMemberId: dre.id,
          startsAt: new Date(fromZoned(timeZone, day, 10 * 60)).toISOString(),
          notifyClient: false,
        },
        BookingSchema,
      ),
    );
    await expect
      .poll(
        async () =>
          BookingCalendarStateSchema.parse(
            await (await page.request.get(`/v1/calendar/bookings/${booked.id}`)).json(),
          ).state,
        { timeout: 100_000, intervals: [2_000] },
      )
      .toBe('written');
    for (const scheme of SCHEMES) {
      await page.goto(`/calendar?date=${formatDate(day)}`);
      await (await hydrated(page.getByTestId('booking-block'))).click();
      const opened = page.getByRole('dialog');
      await expect(opened.getByTestId('booking-google-calendar')).toHaveText(
        'Also in Google Calendar',
      );
      await page.addStyleTag({ content: DATE_LINES_FIXED });
      await still(page, scheme);
      await expect
        .soft(opened)
        .toHaveScreenshot(`booking-sheet-google-${String(width)}-${scheme}.png`, {
          ...SHOT,
          mask: [opened.getByTestId('booking-when')],
        });
    }

    // Busy times only: bookings aren't added, and Pepper offers to (S71, AC-X-167).
    const busyOnly = await page.request.post('/v1/calendar/google/connect', { headers: origin });
    expect(busyOnly.status(), await busyOnly.text()).toBe(200);
    const busyBack = new URL(CalendarConnectStartSchema.parse(await busyOnly.json()).url);
    const busyDone = await page.request.post('/v1/calendar/google/callback', {
      data: { code: 'sandbox-busy-only', state: busyBack.searchParams.get('state') },
      headers: origin,
    });
    expect(busyDone.status(), await busyDone.text()).toBe(200);
    await shots('more-calendar-busy-only');

    // Google refuses the refresh at the connect's first read (`sandbox-expired`).
    const connect = await page.request.post('/v1/calendar/google/connect', { headers: origin });
    expect(connect.status(), await connect.text()).toBe(200);
    const back = new URL(CalendarConnectStartSchema.parse(await connect.json()).url);
    const done = await page.request.post('/v1/calendar/google/callback', {
      data: { code: 'sandbox-expired', state: back.searchParams.get('state') },
      headers: origin,
    });
    expect(done.status(), await done.text()).toBe(200);
    await shots('more-calendar-reconnect');
    for (const scheme of SCHEMES) {
      await page.goto('/');
      const card = page.getByRole('region', { name: 'Reconnect your Google Calendar' });
      await expect(card).toBeVisible();
      await still(page, scheme);
      await expect
        .soft(card)
        .toHaveScreenshot(`home-calendar-reconnect-${String(width)}-${scheme}.png`, SHOT);
    }
  });
}

for (const width of WIDTHS) {
  test(`Calendar, Clients and a profile at ${String(width)} px, light and dark`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const { date, audy } = await southsideDay(page);

    if (width === 375) {
      // AC-X-6 at 375 px: the calendar (with its booking blocks), the list and a profile.
      for (const path of [`/calendar?date=${date}`, '/clients', `/clients/${audy}`]) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectTapTargets(page, path);
      }
    }

    for (const scheme of SCHEMES) {
      await page.goto(`/calendar?date=${date}`);
      await expect(page.getByTestId('booking-block')).toHaveCount(4);
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`calendar-${String(width)}-${scheme}.png`, {
        ...SHOT,
        mask: [page.getByTestId('calendar-day')],
      });

      await page.goto('/clients');
      await expect(page.getByRole('list', { name: 'Clients' }).getByRole('link')).toHaveCount(3);
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`clients-${String(width)}-${scheme}.png`, SHOT);

      // A client with no contact and only a coming visit: the empty states and their actions.
      await page.goto(`/clients/${audy}`);
      await expect(page.getByRole('button', { name: 'Add a phone or email' })).toBeVisible();
      await expect(page.getByText('No visits in the last two months.')).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`client-${String(width)}-${scheme}.png`, {
        ...SHOT,
        mask: [page.getByTestId('upcoming-visits').locator('p').first()],
      });

      // S50: the editor with tags and birthday, and Delete waiting for the coming visit.
      const sheet = page.getByRole('dialog');
      await (await hydrated(page.getByRole('button', { name: 'Edit details' }))).click();
      await expect(sheet.getByLabel('Tags (optional)')).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`client-edit-${String(width)}-${scheme}.png`, {
        ...SHOT,
        fullPage: false,
      });
      await page.keyboard.press('Escape');
      await (await hydrated(page.getByRole('button', { name: 'Delete client' }))).click();
      await expect(sheet.getByTestId('delete-confirm')).toContainText('1 visit coming up');
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`client-delete-${String(width)}-${scheme}.png`, {
        ...SHOT,
        fullPage: false,
      });
      await page.keyboard.press('Escape');
    }
  });
}

for (const width of WIDTHS) {
  test(`Haven't been back, empty and with regulars, at ${String(width)} px, light and dark`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts', type: 'Barbershop' });

    // AC-W4-9: what fills it, and the import.
    await page.goto('/clients/win-back');
    await expect(page.getByRole('link', { name: 'Import past visits' })).toBeVisible();
    if (width === 375) await expectTapTargets(page, 'the empty win-back list');
    for (const scheme of SCHEMES) {
      await still(page, scheme);
      await expect
        .soft(page)
        .toHaveScreenshot(`win-back-empty-${String(width)}-${scheme}.png`, SHOT);
    }

    // Three regulars past their gap (dates from today, so the days late stay the same; the
    // dates themselves are masked), one without an email; the mailing address set.
    const { services } = ServicesResponseSchema.parse(
      await (await page.request.get('/v1/services')).json(),
    );
    const { staff } = StaffResponseSchema.parse(await (await page.request.get('/v1/staff')).json());
    const service = services.find((each) => each.active)?.name ?? '';
    const owner = staff[0]?.displayName ?? '';
    const ago = (days: number) =>
      new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    await importVisitsFile(
      page,
      [
        'Date,Time,Client,Email,Phone,Service,Staff,Length,Price,Status',
        `${ago(70)},10:00 AM,Ana Ruiz,ana.ruiz@example.com,555-010-3001,${service},${owner},45,45,done`,
        `${ago(40)},10:00 AM,Ana Ruiz,ana.ruiz@example.com,555-010-3001,${service},${owner},45,45,done`,
        `${ago(100)},11:00 AM,Ben Ito,,555-010-3002,${service},${owner},45,45,done`,
        `${ago(60)},11:00 AM,Ben Ito,,555-010-3002,${service},${owner},45,45,done`,
        `${ago(150)},1:00 PM,Cleo Hart,cleo@example.com,555-010-3003,${service},${owner},45,45,done`,
        `${ago(90)},1:00 PM,Cleo Hart,cleo@example.com,555-010-3003,${service},${owner},45,45,done`,
      ].join('\n'),
    );
    const address = await page.request.patch('/v1/feed/settings', {
      data: { mailingAddress: '12 Juniper Lane\nPortland, OR 97201' },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(address.ok(), await address.text()).toBe(true);
    await page.goto('/clients/win-back');
    await expect(page.getByTestId('win-back-row')).toHaveCount(3);
    if (width === 375) await expectTapTargets(page, 'the win-back list');
    for (const scheme of SCHEMES) {
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`win-back-${String(width)}-${scheme}.png`, {
        ...SHOT,
        mask: [page.getByTestId('win-back-meta')],
      });
    }
  });
}

/** The open sheet's main action: in its footer, at the bottom of the phone (D3, AC-X-9). */
async function expectActionAtTheBottom(page: Page, name: string): Promise<void> {
  // Measured once the sheet has slid in.
  await page
    .getByRole('dialog')
    .evaluate((sheet) => Promise.all(sheet.getAnimations().map((motion) => motion.finished)));
  const action = page
    .getByRole('dialog')
    .locator('[data-slot="sheet-footer"]')
    .getByRole('button', { name, exact: true });
  const box = await action.boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect(box, `${name} in the sheet's footer`).not.toBeNull();
  if (box === null) return;
  expect(box.y + box.height, `${name} near the bottom`).toBeGreaterThan(height - 120);
  expect(box.y + box.height, `${name} on the screen`).toBeLessThanOrEqual(height);
}

for (const width of WIDTHS) {
  test(`Services, Team, a staff member and the booking sheets at ${String(width)} px, light and dark`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const { date, dre } = await southsideDay(page);
    const dialog = page.getByRole('dialog');

    if (width === 375) {
      // AC-X-6 at 375 px: the screens, then each sheet open with its action in thumb reach.
      for (const path of ['/services', '/services/rules', '/team', `/team/${dre}`]) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectTapTargets(page, path);
      }
      const sheets = [
        { path: '/services', open: 'Add service', action: 'Add service' },
        { path: '/services', open: 'Edit Skin fade', action: 'Save' },
        { path: '/team', open: 'Add staff member', action: 'Add' },
        { path: `/calendar?date=${date}`, open: 'New booking', action: 'Book' },
      ];
      for (const { path, open, action } of sheets) {
        await page.goto(path);
        await (await hydrated(page.getByRole('button', { name: open, exact: true }))).click();
        await expect(dialog).toBeVisible();
        await expectActionAtTheBottom(page, action);
        await expectTapTargets(page, `the ${open} sheet`);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
      await page.goto(`/calendar?date=${date}`);
      await (await hydrated(page.getByTestId('booking-block').first())).click();
      await expectActionAtTheBottom(page, 'Move');
      await expectTapTargets(page, 'the booking sheet');
    }

    for (const scheme of SCHEMES) {
      await page.goto('/services');
      await expect(page.getByTestId('service')).toHaveCount(2);
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`services-${String(width)}-${scheme}.png`, {
        ...SHOT,
        mask: [page.getByRole('link', { name: /^\/book\// })],
      });

      await page.goto('/team');
      await expect(page.getByTestId('staff-member')).toHaveCount(2);
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`team-${String(width)}-${scheme}.png`, {
        ...SHOT,
        mask: [page.getByTestId('members').getByText(/@example\.test$/)],
      });

      await page.goto(`/team/${dre}`);
      await expect(page.getByRole('heading', { name: 'Dre', level: 1 })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Save hours' })).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`staff-${String(width)}-${scheme}.png`, SHOT);

      // The booking sheet (Marcus at 9:30 with Dre) and the new-booking sheet, on the screen.
      await page.goto(`/calendar?date=${date}`);
      await (await hydrated(page.getByTestId('booking-block').first())).click();
      await expect(dialog.getByTestId('booking-status')).toBeVisible();
      await page.addStyleTag({ content: DATE_LINES_FIXED });
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`booking-sheet-${String(width)}-${scheme}.png`, {
        ...SHOT,
        fullPage: false,
        // The day moves with today; the client row (S50.2) stays in the picture. Each masked
        // date is one full-width line, so a longer day's name can't wrap it and move the sheet
        // (S51.2: "Wednesday, November 11" wrapped at 412 px and failed the shot on that day).
        mask: [dialog.getByTestId('booking-when'), page.getByTestId('calendar-day')],
      });
      await page.keyboard.press('Escape');
      await (
        await hydrated(page.getByRole('button', { name: 'New booking', exact: true }))
      ).click();
      await expect(dialog.getByTestId('free-times')).toBeVisible();
      // The masked day line is as wide as the longer of "Calendar" and the day's name, so a
      // short day ("Fri, Dec 4") shrank the mask and failed the shot on that day (S78.2): one
      // fixed width, whatever the day.
      await page.addStyleTag({
        content: '[data-testid="calendar-day"] { width: 16rem !important; }',
      });
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`new-booking-${String(width)}-${scheme}.png`, {
        ...SHOT,
        fullPage: false,
        mask: [dialog.getByLabel('Day', { exact: true }), page.getByTestId('calendar-day')],
      });
      await page.keyboard.press('Escape');
    }
  });
}

// "Repeat" in the new-booking sheet (S72, AC-X-187) at 375 px: every date checked, a taken one
// with the nearest free times. The dates move with today, so they are masked; the layout,
// badges and words are what the picture holds.
test('the new-booking sheet repeating every week at 375 px, light and dark', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 375, height: 900 });
  await onboardOwner(page, { business: 'Southside Cuts' });
  const { date, dre, audy } = await southsideDay(page);
  const { business } = CurrentBusinessResponseSchema.parse(
    await (await page.request.get('/v1/tenant')).json(),
  );
  const services = ServicesResponseSchema.parse(
    await (await page.request.get('/v1/services')).json(),
  ).services;
  // Two weeks on, Dre is taken at noon.
  await post(
    page,
    '/v1/bookings',
    {
      clientId: audy,
      serviceId: services.find((service) => service.name === 'Skin fade')?.id,
      staffMemberId: dre,
      startsAt: new Date(
        fromZoned(business.timeZone, addDays(parseDate(date), 14), 12 * 60),
      ).toISOString(),
      notifyClient: false,
    },
    { parse: (body: unknown) => body },
  );
  const dialog = page.getByRole('dialog');
  for (const scheme of SCHEMES) {
    await page.goto(`/calendar?date=${date}`);
    await (await hydrated(page.getByRole('button', { name: 'New booking', exact: true }))).click();
    await dialog.getByLabel('Name or email').fill('Marcus');
    await dialog.getByRole('button', { name: 'Search' }).click();
    await dialog.getByRole('button', { name: /Marcus Bell/ }).click();
    await dialog.getByTestId('free-times').getByRole('button', { name: '12:00 PM' }).click();
    await dialog.getByLabel('Repeat').selectOption({ label: 'Every week' });
    await dialog.getByLabel('For').selectOption({ label: '4 visits' });
    await expect(dialog.getByTestId('series-summary')).toHaveText('3 of 4 dates are free.');
    // Nothing in the sheet runs past the screen's edge (D12: two selects side by side did).
    const right = await dialog.evaluate((root) =>
      Math.max(...Array.from(root.querySelectorAll('*'), (el) => el.getBoundingClientRect().right)),
    );
    expect(right).toBeLessThanOrEqual(375);
    await expectActionAtTheBottom(page, 'Book 3 visits');
    await expectTapTargets(page, 'the repeat dates');
    await dialog.getByTestId('series-dates').scrollIntoViewIfNeeded();
    await still(page, scheme);
    await expect.soft(page).toHaveScreenshot(`new-booking-repeat-375-${scheme}.png`, {
      ...SHOT,
      fullPage: false,
      mask: [
        dialog.getByTestId('series-date-when'),
        dialog.getByTestId('series-dates').getByRole('button'),
        dialog.getByLabel('Day', { exact: true }),
        page.getByTestId('calendar-day'),
      ],
    });
    await page.keyboard.press('Escape');
  }
});

for (const width of WIDTHS) {
  test(`Autonomy, What I know and Waitlist at ${String(width)} px, light and dark`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const anything = { parse: (value: unknown) => value };
    // A fact's source line ends with the day it was added, which moves.
    const addedOn = () => page.getByText(/ · [A-Z][a-z]{2} \d{1,2}$/);

    if (width === 375) {
      // AC-X-6 at 375 px: Autonomy's switch row and dial, the empty memory and waitlist.
      for (const path of ['/autonomy', '/memory', '/waitlist']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectTapTargets(page, path);
      }
      await expect(page.getByRole('link', { name: 'Add someone in chat' })).toBeVisible();

      // The S43 top-up: a change far down the page is confirmed in view, above the tabs.
      await page.goto('/autonomy');
      // S53: the actions are behind "Customise each action" while a preset is chosen.
      await (await hydrated(page.getByRole('button', { name: 'Customise each action' }))).click();
      await expectTapTargets(page, 'autonomy, each action open');
      const dial = page.getByRole('radiogroup', { name: 'Offering open slots to the waitlist' });
      await dial.scrollIntoViewIfNeeded();
      await hydrated(dial.getByRole('radio', { name: 'Do it and tell me' }));
      await dial.getByText('Do it and tell me').click();
      const saved = toast(page);
      await expect(saved).toContainText('Saved.');
      const box = await saved.boundingBox();
      expect(box, 'the saved toast').not.toBeNull();
      if (box !== null) {
        expect(box.y, 'the toast on the screen').toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, 'the toast above the tabs').toBeLessThanOrEqual(900 - 52);
      }
      await expectTapTargets(page, 'autonomy, with the saved toast');
      // It goes by itself; then the dial goes back to "Ask me" for the shots.
      await expect(saved).toHaveCount(0, { timeout: 10_000 });
      await dial.getByText('Ask me', { exact: true }).click();
      await expect(saved).toContainText('Saved.');
      await expect(saved).toHaveCount(0, { timeout: 10_000 });
    }

    for (const scheme of SCHEMES) {
      await page.goto('/autonomy');
      await expect(page.getByRole('switch', { name: 'Ask me first for everything' })).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`autonomy-${String(width)}-${scheme}.png`, SHOT);
      // Each action open, with its 30-day count (S53).
      await (await hydrated(page.getByRole('button', { name: 'Customise each action' }))).click();
      await expect(page.getByTestId('count-booking.move')).toBeVisible();
      await still(page, scheme);
      await expect
        .soft(page)
        .toHaveScreenshot(`autonomy-custom-${String(width)}-${scheme}.png`, SHOT);

      await page.goto('/memory');
      await expect(page.getByRole('link', { name: 'Tell Pepper in chat' })).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`memory-empty-${String(width)}-${scheme}.png`, SHOT);

      await page.goto('/waitlist');
      await expect(page.getByRole('link', { name: 'Add someone in chat' })).toBeVisible();
      await still(page, scheme);
      await expect
        .soft(page)
        .toHaveScreenshot(`waitlist-empty-${String(width)}-${scheme}.png`, SHOT);
    }

    // What I know with something in it: a note about the shop and one about a client.
    const { marcus } = await southsideDay(page);
    await post(
      page,
      '/v1/memory/facts',
      { subject: { type: 'business' }, key: 'parking', value: 'Free on the street after 6 pm' },
      anything,
    );
    await post(
      page,
      '/v1/memory/facts',
      {
        subject: { type: 'client', id: marcus },
        key: 'usual_service',
        value: 'Skin fade, a #1 on the sides',
      },
      anything,
    );
    if (width === 375) {
      await page.goto('/memory');
      await expect(page.getByText('Free on the street after 6 pm')).toBeVisible();
      await expectTapTargets(page, 'what I know, with facts');
    }
    for (const scheme of SCHEMES) {
      await page.goto('/memory');
      await expect(page.getByText('Skin fade, a #1 on the sides')).toBeVisible();
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`memory-${String(width)}-${scheme}.png`, {
        ...SHOT,
        mask: [addedOn()],
      });
    }
  });
}

for (const width of WIDTHS) {
  test(`Client import's four steps at ${String(width)} px, light and dark`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    await post(page, '/v1/clients', { name: 'Ben Ito', phone: '+15550101002' }, ClientSchema);
    const shots = async (name: string, mask: Locator[] = []) => {
      if (width === 375) {
        await expectTapTargets(page, `the import's ${name}`);
        await expectImportActionAtTheBottom(page);
      }
      for (const scheme of SCHEMES) {
        await still(page, scheme);
        await expect
          .soft(page)
          .toHaveScreenshot(`import-${name}-${String(width)}-${scheme}.png`, { ...SHOT, mask });
      }
    };

    await page.goto('/clients/import');
    await hydrated(page.getByRole('button', { name: 'Pick a file' }));
    await shots('file');

    await page.getByTestId('import-input').setInputFiles({
      name: 'clients.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(IMPORT_CSV),
    });
    await expect(page.getByRole('heading', { name: 'Check the columns' })).toBeVisible();
    await shots('columns');

    await page.getByRole('button', { name: 'Check the clients' }).click();
    await expect(page.getByTestId('import-sentence')).toBeVisible();
    await shots('clients');

    await page.getByRole('button', { name: 'Import 3 clients' }).click();
    await expect(page.getByRole('heading', { name: 'Your clients are in' })).toBeVisible({
      timeout: 60_000,
    });
    // The undo's last day moves with today, and so would its width (a longer weekday wraps
    // the line): one fixed day of the same form, masked as well.
    await fixUndoDay(page);
    await shots('done', [page.getByTestId('import-undo-until')]);
  });
}

for (const width of WIDTHS) {
  test(`A visits import, its new clients and a profile at ${String(width)} px, light and dark`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts', type: 'Barbershop' });
    const { services } = ServicesResponseSchema.parse(
      await (await page.request.get('/v1/services')).json(),
    );
    const { staff } = StaffResponseSchema.parse(await (await page.request.get('/v1/staff')).json());
    const service = services.find((each) => each.active)?.name ?? '';
    const owner = staff[0]?.displayName ?? '';
    const shots = async (name: string, mask: Locator[] = [], action = true) => {
      if (width === 375) {
        await expectTapTargets(page, `the ${name}`);
        if (action) await expectImportActionAtTheBottom(page);
      }
      for (const scheme of SCHEMES) {
        await still(page, scheme);
        await expect
          .soft(page)
          .toHaveScreenshot(`${name}-${String(width)}-${scheme}.png`, { ...SHOT, mask });
      }
    };

    await page.goto('/clients/import');
    await hydrated(page.getByRole('button', { name: 'Pick a file' }));
    await page.getByTestId('import-input').setInputFiles({
      name: 'appointments.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(visitsCsv({ service, staff: owner })),
    });
    await expect(page.getByRole('heading', { name: 'Check the columns' })).toBeVisible();
    await shots('import-visits-columns');

    await page.getByRole('button', { name: 'Check the visits' }).click();
    await expect(page.getByTestId('import-notice').first()).toBeVisible();
    await shots('import-visits');

    await page.getByRole('button', { name: 'Import 4 visits' }).click();
    await expect(page.getByRole('heading', { name: 'Your visits are in' })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByTestId('import-taken')).toBeVisible();
    // The undo's last day moves with today, and so would its width (a longer weekday wraps
    // the line): one fixed day of the same form, masked as well.
    await fixUndoDay(page);
    await shots('import-visits-done', [page.getByTestId('import-undo-until')]);

    await page.getByTestId('import-see-clients').click();
    await expect(page.getByTestId('clients-import-filter')).toBeVisible();
    await shots('clients-imported', [], false);

    await page.getByRole('link', { name: /Ana Ruiz/ }).click();
    await expect(page.getByTestId('client-birthday')).toBeVisible();
    await shots('client-imported', [], false);
  });
}

/** The step's main action sits at the bottom, above the tabs, within thumb reach (D3). */
async function expectImportActionAtTheBottom(page: Page): Promise<void> {
  const box = await page.getByTestId('import-actions').boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect(box, 'the import step’s actions').not.toBeNull();
  if (box === null) return;
  expect(box.y + box.height, 'the actions near the bottom').toBeGreaterThan(height - 160);
  expect(box.y + box.height, 'the actions on the screen').toBeLessThanOrEqual(height);
}

for (const width of WIDTHS) {
  test(`The help centre and support at ${String(width)} px, light and dark`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    const phone = width === 375;
    const shots = async (name: string, mask: ReturnType<Page['locator']>[] = []) => {
      if (phone) {
        await expectTapTargets(page, name);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(wide, `${name} scrolls sideways`).toBeLessThanOrEqual(width);
      }
      for (const scheme of SCHEMES) {
        await still(page, scheme);
        await expect
          .soft(page)
          .toHaveScreenshot(`${name}-${String(width)}-${scheme}.png`, { ...SHOT, mask });
      }
      await page.emulateMedia({ colorScheme: 'light' });
    };

    // Signed out (S59, AC-X-13/17): the help centre, an article and the public form.
    await page.goto('/help');
    await expect(page.getByRole('heading', { name: 'How can we help?', level: 1 })).toBeVisible();
    await shots('help');
    await page.goto('/help/import-clients');
    await expect(page.getByRole('heading', { name: 'Still stuck?' })).toBeVisible();
    await shots('help-article');
    await page.goto('/help/contact');
    await hydrated(page.getByRole('button', { name: 'Send to Pepper' }));
    await shots('help-contact');

    // Signed out (S59.5, AC-X-54/56): the policies, and the privacy policy where the AI
    // disclosure's link lands, highlighted (the screen, not the whole page).
    await page.goto('/terms');
    await expect(page.getByRole('heading', { name: 'Terms of service', level: 1 })).toBeVisible();
    await shots('terms');
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { name: 'Privacy policy', level: 1 })).toBeVisible();
    await shots('privacy');
    await page.goto('/privacy#ai');
    await expect(page.getByRole('heading', { name: 'Pepper, the AI assistant' })).toBeInViewport();
    for (const scheme of SCHEMES) {
      await still(page, scheme);
      await expect.soft(page).toHaveScreenshot(`privacy-ai-${String(width)}-${scheme}.png`, {
        ...SHOT,
        fullPage: false,
      });
    }
    await page.emulateMedia({ colorScheme: 'light' });

    // Signed in (AC-X-14/15): no requests yet, the form, then a request's thread and the list.
    const owner = await onboardOwner(page, { business: 'Southside Cuts' });
    await page.goto('/support');
    await expect(page.getByText('No requests yet')).toBeVisible();
    await shots('support-empty');
    await page.goto('/support/new?from=%2Fmore');
    await hydrated(page.getByRole('button', { name: 'Send to Pepper' }));
    await shots('support-new', [page.getByText(/@example\.test/)]);
    // One screenshot with it (S59.2.3): a fixed image, so the thumbnails shoot the same each run.
    const uploaded = await page.request.post('/v1/support/screenshots', {
      data: await solidColorPhoto(1170, 2532, 'png', { r: 214, g: 196, b: 176 }),
      headers: { origin: new URL(page.url()).origin, 'content-type': 'image/png' },
    });
    expect(uploaded.status()).toBe(201);
    const created = await post(
      page,
      '/v1/support/threads',
      {
        kind: 'question',
        message: 'Can Randy have his own hours on Saturdays?',
        context: { page: '/team' },
        screenshotIds: [SupportScreenshotSchema.parse(await uploaded.json()).id],
      },
      SupportCreatedSchema,
    );
    await page.goto(`/support/${created.id ?? ''}`);
    await expect(page.getByText('Waiting on Pepper')).toBeVisible();
    await loaded(page.getByTestId('message-screenshots').getByRole('img'));
    // The reference and the times change every run.
    await shots('support-thread', [
      page.getByTestId('support-thread-reference'),
      page.getByText(/^Today, /),
      page.getByText(/@example\.test/),
    ]);
    await page.goto('/support');
    await expect(page.getByRole('link', { name: /Can Randy have his own hours/ })).toBeVisible();
    await shots('support-list', [page.getByText(/^PEP-/), page.getByText(/^· Today, /)]);

    // The support console (S59.2, AC-X-21): this owner is made a Pepper operator for the shots.
    makeOperator(owner.email);
    await page.goto(`/ops/threads/${created.id ?? ''}`);
    await hydrated(page.getByRole('button', { name: 'Save note' }));
    await loaded(page.getByTestId('message-screenshots').getByRole('img'));
    await shots('ops-thread', [
      page.getByTestId('ops-thread-reference'),
      page.getByText(/^Today, .*UTC$/),
      page.getByText(/^· Southside Cuts$/),
    ]);
    // S59.2.2 (AC-X-26): solved by the team, the requester is asked whether it helped.
    const solved = await page.request.patch(`/v1/ops/threads/${created.id ?? ''}`, {
      data: { status: 'solved' },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(solved.status()).toBe(200);
    await page.goto(`/support/${created.id ?? ''}`);
    await hydrated(page.getByRole('button', { name: 'Not helpful', exact: true }));
    await shots('support-thread-solved', [
      page.getByTestId('support-thread-reference'),
      page.getByText(/^Today, /),
      page.getByTestId('support-thread-seen'),
    ]);
    // The team's saved replies (AC-X-23) are shared by every operator, so only the form and
    // this test's own reply are shot, not the list around them.
    await page.goto('/ops/replies');
    await hydrated(page.getByRole('button', { name: 'Save reply' }));
    const addForm = page.getByRole('region', { name: 'Add a saved reply' });
    for (const scheme of SCHEMES) {
      await still(page, scheme);
      await partShot(page, addForm, `ops-replies-add-${String(width)}-${scheme}.png`);
    }
    await page.emulateMedia({ colorScheme: 'light' });
    // Titled to sort first, above anything the team (or another test) has saved.
    await page.getByLabel('Title', { exact: true }).fill('A barber’s own hours');
    await page
      .getByLabel('Reply', { exact: true })
      .fill('Hi {first name}, open Team, pick the barber and set their hours.');
    await page.getByRole('button', { name: 'Save reply' }).click();
    await expect(page.getByRole('status')).toContainText('Saved “A barber’s own hours”.');
    if (phone) {
      await expectTapTargets(page, 'ops-replies');
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(wide, 'ops-replies scrolls sideways').toBeLessThanOrEqual(width);
    }
    const ownReply = page.getByRole('listitem').first();
    await expect(ownReply).toContainText('A barber’s own hours');
    for (const scheme of SCHEMES) {
      await still(page, scheme);
      await partShot(page, ownReply, `ops-replies-item-${String(width)}-${scheme}.png`);
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await deleteSavedReplies(page, 'A barber’s own hours');
    const signedOut = await page.request.post('/v1/public/support', {
      // Its own address each run: the form takes 3 an hour per email (AC-X-17).
      data: {
        email: `locked-out-${unique('mo')}@example.test`,
        name: 'Mo',
        message: 'I can’t sign in to Pepper.',
      },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(signedOut.status()).toBe(201);
    const { reference } = SupportCreatedSchema.parse(await signedOut.json());
    await page.goto('/ops');
    await page
      .getByRole('link', { name: new RegExp(reference) })
      .first()
      .click();
    await hydrated(page.getByRole('button', { name: 'Save note' }));
    await shots('ops-request', [
      page.getByText(reference),
      page.getByText(/UTC$/),
      page.getByText(/^locked-out-.*@example\.test$/),
    ]);
  });
}

/** Puts fixed text in place of a day that moves with today (a mask follows the text's width). */
async function fixedText(part: Locator, text: string): Promise<void> {
  await part.evaluate((element, fixed) => {
    element.textContent = fixed;
  }, text);
}

for (const width of WIDTHS) {
  test(`Deposits: the service sheet, the payment and the manage page at ${String(width)} px, light and dark`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    await onboardOwner(page, { business: 'Southside Cuts' });
    const slug = await southsideMenu(page);
    // Payments ready in the sandbox, then a $15 deposit on the skin fade (AC-X-121).
    const origin = { origin: new URL(page.url()).origin };
    const onboarding = await page.request.post('/v1/payments/onboarding', { headers: origin });
    expect(onboarding.ok(), await onboarding.text()).toBe(true);
    await stripeSays(page, 'ready');
    const phone = width === 375;
    const shots = async (name: string, options: { fullPage?: boolean } = {}) => {
      if (phone) await expectTapTargets(page, name);
      for (const scheme of SCHEMES) {
        await still(page, scheme);
        await expect
          .soft(page)
          .toHaveScreenshot(`${name}-${String(width)}-${scheme}.png`, { ...SHOT, ...options });
      }
      await page.emulateMedia({ colorScheme: 'light' });
    };

    await page.goto('/services');
    await (await hydrated(page.getByRole('button', { name: 'Edit Skin fade' }))).click();
    const sheet = page.getByRole('dialog', { name: 'Edit Skin fade' });
    await sheet.getByRole('radio', { name: 'Amount' }).click();
    await sheet.getByLabel('Deposit ($)').fill('15');
    await shots('deposit-sheet', { fullPage: false });
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet).toBeHidden();

    // The cancellation-policy builder (S67.2, AC-X-130/131): on, a $20 no-show, Pepper's sentence.
    const policy = page
      .getByRole('region', { name: 'Your booking page' })
      .getByRole('form', { name: 'Cancellation policy' });
    await policy
      .getByRole('radiogroup', { name: 'Cancellation policy' })
      .getByRole('radio', { name: 'On' })
      .click();
    await policy
      .getByRole('radiogroup', { name: 'A no-show costs' })
      .getByRole('radio', { name: 'Amount' })
      .click();
    await policy.getByLabel('No-show fee ($)').fill('20');
    await expect(policy.getByTestId('policy-preview')).toContainText(
      'No-shows may be charged $20.',
    );
    if (phone) await expectTapTargets(page, 'policy-builder');
    for (const scheme of SCHEMES) {
      await still(page, scheme);
      await expect.soft(policy).toHaveScreenshot(`policy-builder-${String(width)}-${scheme}.png`, {
        animations: 'disabled',
        maxDiffPixelRatio: 0.01,
      });
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await policy.getByRole('button', { name: 'Save policy' }).click();
    await expect(
      policy.getByText('Saved. Clients see it when they book and in their emails.'),
    ).toBeVisible();

    // A client books the skin fade three days ahead: the terms, then the (sandbox's) card.
    await page.goto(`/book/${slug}`);
    await (await hydrated(page.getByRole('button', { name: /^Skin fade/ }))).click();
    await page.getByRole('button', { name: /^Anyone available/ }).click();
    await page.getByRole('group', { name: 'Day' }).getByRole('button').nth(3).click();
    await page.getByTestId('free-times').getByRole('button').first().click();
    const email = `${unique('dee')}@example.test`;
    await page.getByLabel('Full name').fill('Dee Park');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send my code' }).click();
    const code = /^ {4}(\d{6})$/m.exec(await emailTo(email, 'is your code'))?.[1] ?? '';
    await page.getByLabel('Code').fill(code);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Almost booked' })).toBeVisible();
    const terms = page.getByTestId('deposit-terms');
    await fixedText(
      terms.getByText(/^Cancel by /),
      'Cancel by Thu, Dec 3, 9:00 AM and you get the $15 back. After that, it’s kept.',
    );
    await fixedText(page.getByText(DATED).first(), 'Thu, Dec 4, 9:00 AM');
    await shots('deposit-pay');

    await page.getByRole('button', { name: 'Pay $15 and book' }).click();
    await expect(page.getByRole('heading', { name: 'You’re booked, Dee' })).toBeVisible();
    await page.getByRole('link', { name: 'Reschedule or cancel' }).click();
    const status = page.getByTestId('deposit-status');
    await expect(status).toContainText('You paid a $15 deposit.');
    await hydrated(page.getByRole('button', { name: 'Cancel booking' }));
    await fixedText(page.getByText(DATED).first(), 'Thu, Dec 4, 9:00 AM');
    await fixedText(
      status,
      'You paid a $15 deposit. Cancel by Thu, Dec 3, 9:00 AM to get it back.',
    );
    await shots('deposit-manage');

    await page.getByRole('button', { name: 'Cancel booking' }).click();
    await expect(page.getByTestId('cancel-deposit')).toHaveText(
      'Cancel now and get your $15 back.',
    );
    await shots('deposit-cancel');

    // The team's booking sheet (S67 top-up, AC-X-129): the deposit in one line.
    const { business } = CurrentBusinessResponseSchema.parse(
      await (await page.request.get('/v1/tenant')).json(),
    );
    const listed = BookingsResponseSchema.parse(
      await (
        await page.request.get('/v1/bookings', {
          params: {
            from: new Date().toISOString(),
            to: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          },
        })
      ).json(),
    );
    const paid = listed.bookings.find((b) => b.source === 'booking_page');
    if (paid === undefined) throw new Error('no booking from the page');
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: business.timeZone }).format(
      new Date(paid.startsAt),
    );
    await page.goto(`/calendar?date=${day}`);
    await (await hydrated(page.getByTestId('booking-block').first())).click();
    const line = page.getByTestId('booking-deposit');
    await expect(line).toHaveText(/^\$15 deposit paid · refundable until /);
    await fixedText(line, '$15 deposit paid · refundable until Thu, Dec 3, 9:00 AM');
    await fixedText(page.getByTestId('booking-when'), 'Thu, Dec 4, 9:00 AM – 9:45 AM');
    await fixedText(page.getByTestId('calendar-day'), 'Thursday, December 4');
    await shots('deposit-team-sheet', { fullPage: false });
  });
}
