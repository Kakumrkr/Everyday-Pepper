import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// The component gallery (S40, DESIGN.md D2, D6, D12; AC-X-3, AC-X-4): screenshots of every
// component at 375, 412 and 1280 px in light and dark, compared with the committed baselines
// (Linux Chromium; a diff fails CI unless the PR updates the baseline, ADR-0044). Also axe in
// both themes and no sideways scroll on a phone. The stack runs with PEPPER_GALLERY=1.
//
// Update the baselines after a deliberate change, on Linux with CI's browser:
//   pnpm --filter @pepper/e2e exec playwright test gallery --project=desktop --update-snapshots

const WIDTHS = [375, 412, 1280] as const;
const SCHEMES = ['light', 'dark'] as const;
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// The widths are set here, so one project is enough.
test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop', 'the widths are set here: desktop only');
});

/** The gallery at `width`, in `colorScheme`, still, with its fonts loaded. */
async function openGallery(
  page: Page,
  width: number,
  colorScheme: (typeof SCHEMES)[number],
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
  const response = await page.goto('/dev/gallery');
  expect(response?.status(), 'the stack needs PEPPER_GALLERY=1').toBe(200);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('heading', { level: 1, name: 'Southside Cuts' })).toBeVisible();
}

for (const width of WIDTHS) {
  for (const scheme of SCHEMES) {
    test(`gallery at ${String(width)} px, ${scheme}`, async ({ page }) => {
      await openGallery(page, width, scheme);
      await expect(page).toHaveScreenshot(`gallery-${String(width)}-${scheme}.png`, {
        fullPage: true,
        animations: 'disabled',
        maxDiffPixelRatio: 0.01,
      });
    });
  }
}

for (const scheme of SCHEMES) {
  test(`the approval sheet at 375 px, ${scheme}`, async ({ page }) => {
    await openGallery(page, 375, scheme);
    await page.getByRole('button', { name: 'Review the move' }).click();
    const sheet = page.getByRole('dialog', { name: 'Move Darius Hill to 4:15?' });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveScreenshot(`sheet-375-${scheme}.png`, {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('button', { name: 'Review the move' })).toBeFocused();
  });
}

test('the gallery passes axe in both themes, with the sheet closed and open', async ({ page }) => {
  for (const scheme of SCHEMES) {
    await openGallery(page, 412, scheme);
    for (const state of ['closed', 'open'] as const) {
      if (state === 'open') await page.getByRole('button', { name: 'Review the move' }).click();
      const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(
        violations.map(({ id, nodes }) => ({ id, targets: nodes.map((n) => n.target.join(' ')) })),
        `${scheme}, sheet ${state}`,
      ).toEqual([]);
    }
  }
});

test('nothing scrolls sideways on a 375 px phone', async ({ page }) => {
  await openGallery(page, 375, 'light');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test('the segmented control filters the day, and keeps one choice', async ({ page }) => {
  await openGallery(page, 412, 'light');
  const day = page.getByRole('list', { name: 'Today’s visits' });
  await expect(day.getByRole('listitem')).toHaveCount(12);
  await page.getByRole('radio', { name: 'Randy' }).click();
  await expect(day.getByRole('listitem')).toHaveCount(5);
  await page.getByRole('radio', { name: 'Randy' }).click();
  await expect(page.getByRole('radio', { name: 'Randy' })).toBeChecked();
  await expect(day.getByRole('listitem')).toHaveCount(5);
});

// Due regulars (S84, AC-X-263): one regular's card and three grouped, at 375 px in light and
// dark; each says in one line why their day was chosen, wrapping and never cut off; axe in both.
for (const scheme of SCHEMES) {
  test(`the due regulars at 375 px, ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const response = await page.goto('/dev/gallery/due');
    expect(response?.status(), 'the stack needs PEPPER_GALLERY=1').toBe(200);
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByTestId('gallery-due-single')).toContainText(
      'Usually every 5 to 6 weeks, now 8. Nothing is booked yet.',
    );
    const group = page.getByTestId('gallery-due-group');
    const lines = [
      'Balayage, gloss and blow-dry finish is usually rebooked every 8 weeks, now 9.',
      'Usually every 3 weeks, now 7.',
      'Usually every 7 to 10 days, now 14.',
    ];
    for (const line of lines) {
      const why = group.getByText(line, { exact: true });
      await expect(why).toBeVisible();
      expect(await why.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
    }
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations.map(({ id }) => id)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await expect(page).toHaveScreenshot(`due-regulars-375-${scheme}.png`, {
      fullPage: true,
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });
}

// S82a top-up (AC-X-255): every client text card outcome on stubbed readings, the answer with
// The day re-plan card (S83, AC-X-259): waiting, and with rows decided, at 375 px in light and
// dark; each row names the client and service in full (a long one wraps), axe in both.
for (const scheme of SCHEMES) {
  test(`the day re-plan card at 375 px, ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const response = await page.goto('/dev/gallery/replan');
    expect(response?.status(), 'the stack needs PEPPER_GALLERY=1').toBe(200);
    await page.evaluate(() => document.fonts.ready);
    const waiting = page.getByTestId('gallery-replan-waiting');
    await expect(waiting.getByTestId('replan-who')).toHaveText([
      'Ana R. · Skin fade',
      'Alexandria Montgomery-F. · Balayage, gloss and blow-dry finish',
      'Darius H. · Beard trim',
    ]);
    for (const line of await page.getByTestId('replan-who').all()) {
      expect(await line.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
    }
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations.map(({ id }) => id)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await expect(page).toHaveScreenshot(`replan-card-375-${scheme}.png`, {
      fullPage: true,
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });
}

// The quiet-week card (S85, AC-X-267, AC-X-268): waiting, partly sent and on a shop new to
// Pepper, at 375 px in light and dark; the line naming who is asked first wraps, never cut off.
for (const scheme of SCHEMES) {
  test(`the quiet-week card at 375 px, ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const response = await page.goto('/dev/gallery/quiet-week');
    expect(response?.status(), 'the stack needs PEPPER_GALLERY=1').toBe(200);
    await page.evaluate(() => document.fonts.ready);
    const waiting = page.getByTestId('gallery-quiet-waiting');
    await expect(waiting.getByRole('heading', { level: 3 })).toHaveText(
      'Thursday, Dec 10 looks 40% full. Offer Thursday times to 3 due regulars?',
    );
    await expect(waiting.getByTestId('quiet-first')).toHaveText(
      'Asks Alexandria Montgomery-F. first: usually every 5 to 6 weeks, now 8.',
    );
    await expect(waiting.getByTestId('quiet-who')).toHaveText([
      'Alexandria Montgomery-F. · Balayage and gloss',
      'Darius H. · Skin fade',
      'Ana R. · Color touch-up',
    ]);
    await expect(waiting.getByRole('button', { name: 'Send all 3' })).toBeVisible();
    await expect(
      page.getByTestId('gallery-quiet-new').getByRole('heading', { level: 3 }),
    ).toHaveText('Thursday, Dec 10 is 10% booked. Offer Thursday times to 1 due regular?');
    await expect(page.getByTestId('gallery-quiet-new')).toContainText(
      'They get an email with one open time.',
    );
    for (const line of await page
      .locator('[data-testid="quiet-first"], [data-testid="quiet-who"]')
      .all()) {
      expect(await line.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
    }
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations.map(({ id }) => id)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await expect(page).toHaveScreenshot(`quiet-week-card-375-${scheme}.png`, {
      fullPage: true,
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });
}

// Reports (S73, AC-X-277, AC-X-278): a busy month and a shop with nothing yet, at 375 px in light
// and dark; every number's counting line is shown in full, wrapping, never cut off.
for (const scheme of SCHEMES) {
  test(`reports at 375 px, ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const response = await page.goto('/dev/gallery/reports');
    expect(response?.status(), 'the stack needs PEPPER_GALLERY=1').toBe(200);
    await page.evaluate(() => document.fonts.ready);
    const month = page.getByTestId('gallery-reports-month');
    await expect(month.getByTestId('report-revenue')).toHaveText('$12,845');
    await expect(month.getByTestId('report-no-shows')).toHaveText('4%');
    // The numbers the Phase 18 gate's C1 and C12 evidence cites, whole at 375 px (S87, AC-X-281).
    for (const id of ['revenue', 'pepper-filled', 'released', 'texts', 'confirm-ask']) {
      const number = month.getByTestId(`report-${id}`);
      await expect(number).toBeVisible();
      expect(
        await number.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return box.left >= 0 && box.right <= window.innerWidth;
        }),
      ).toBe(true);
    }
    await expect(month.getByTestId('report-confirm-ask')).toHaveText('6%');
    await expect(month.getByText('vs 33% unasked')).toBeVisible();
    // A long service name is read whole, wrapping.
    await expect(
      month.getByText('Balayage, gloss and blow-dry finish with a deep conditioning treatment'),
    ).toBeVisible();
    const lines = month.getByTestId('report-counted');
    await expect(lines).toHaveCount(8);
    for (const line of await page.getByTestId('report-counted').all()) {
      await expect(line).toBeVisible();
      expect(
        await line.evaluate(
          (el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1,
        ),
      ).toBe(false);
    }
    await expect(
      page.getByTestId('gallery-reports-empty').getByRole('link', { name: 'Open the calendar' }),
    ).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations.map(({ id }) => id)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await expect(page).toHaveScreenshot(`reports-375-${scheme}.png`, {
      fullPage: true,
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });
}

// Why? open, at 375 px in light and dark, and axe in both.
for (const scheme of SCHEMES) {
  test(`the client text cards at 375 px, ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const response = await page.goto('/dev/gallery/client-texts');
    expect(response?.status(), 'the stack needs PEPPER_GALLERY=1').toBe(200);
    await page.evaluate(() => document.fonts.ready);
    // S82b top-up: the card already offers the reply, so its visit line doesn't ask for one.
    await expect(
      page.getByTestId('gallery-client-text-answer').getByTestId('client-text-visit'),
    ).toHaveText('No visit booked.');
    await expect(
      page.getByTestId('gallery-client-text-holding-reply').getByTestId('client-text-visit'),
    ).toHaveText('No visit booked.');
    const answer = page.getByTestId('client-text-answer');
    await answer.getByRole('button', { name: 'Why?' }).click();
    await expect(answer.getByRole('listitem')).toHaveText(['Fade', 'Fade deposit']);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations.map(({ id }) => id)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await expect(page).toHaveScreenshot(`client-text-cards-375-${scheme}.png`, {
      fullPage: true,
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });
}
