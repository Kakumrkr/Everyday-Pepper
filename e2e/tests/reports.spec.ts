import { AxeBuilder } from '@axe-core/playwright';
import { ServicesResponseSchema, StaffResponseSchema } from '@pepper/contracts';
import { expect, test } from '@playwright/test';
import { goTo, hydrated, importVisitsFile, onboardOwner } from './helpers.js';
import { expectTapTargets } from './tap-targets.js';

// Reports through the screens (S73, ADR-0078; AC-X-269, AC-X-272, AC-X-277, AC-X-278): a new
// owner finds Reports in the Pepper group, empty and saying what to do; once past visits are
// in, the numbers equal the file's sums, the period links change them, and every counting line
// is shown in full at 375 px.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const DAY_MS = 86_400_000;
/** A UTC calendar day `back` days ago: far enough from today that no time zone changes it. */
const daysAgo = (back: number) => new Date(Date.now() - back * DAY_MS).toISOString().slice(0, 10);

test('reports (AC-X-269, AC-X-272, AC-X-277, AC-X-278): empty, then the file’s sums', async ({
  page,
}) => {
  test.setTimeout(150_000);
  await onboardOwner(page, { type: 'Barbershop' });

  // AC-X-277: in the Pepper group; empty, it says what to do next.
  await goTo(page, 'Reports');
  await expect(page).toHaveURL(/\/reports$/);
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
  await expect(page.getByText('Nothing to count in the last 30 days yet')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the calendar' })).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()).violations.map((v) => v.id),
  ).toEqual([]);

  const { services } = ServicesResponseSchema.parse(
    await (await page.request.get('/v1/services')).json(),
  );
  const { staff } = StaffResponseSchema.parse(await (await page.request.get('/v1/staff')).json());
  const service = services.find((each) => each.active);
  const owner = staff[0]?.displayName;
  if (service === undefined || owner === undefined) throw new Error('no service or staff');
  // Two visits in the last 30 days ($45 + $60), one 50 days ago ($30): imported, so revenue.
  await importVisitsFile(
    page,
    [
      'Date,Time,Client,Email,Phone,Service,Staff,Length,Price,Status',
      `${daysAgo(10)},10:00 AM,Ana Ruiz,,555-010-3001,${service.name},${owner},45,45,done`,
      `${daysAgo(20)},11:00 AM,Ben Ito,,555-010-3002,${service.name},${owner},45,60,done`,
      `${daysAgo(50)},1:00 PM,Cy Diaz,,555-010-3003,${service.name},${owner},45,30,done`,
    ].join('\n'),
  );

  // AC-X-269, AC-X-272: the numbers are the file's sums.
  await page.reload();
  const revenue = page.getByRole('region', { name: 'Booked revenue' });
  await expect(revenue.getByTestId('report-revenue')).toHaveText('$105');
  await expect(page.getByText('Booked revenue · 2 visits')).toBeVisible();
  const services30 = page.getByRole('region', { name: 'Top services' }).getByRole('listitem');
  await expect(services30).toHaveCount(1);
  await expect(services30.first()).toContainText(service.name);
  await expect(services30.first()).toContainText('2 visits');
  await expect(page.getByTestId('report-no-shows')).toHaveText('None yet');

  // AC-X-278: every counting line in full at 375 px, nothing scrolls sideways.
  for (const line of await page.getByTestId('report-counted').all()) {
    await expect(line).toBeVisible();
    expect(await line.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
  await expectTapTargets(page, 'Reports with numbers');
  expect(
    (await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()).violations.map((v) => v.id),
  ).toEqual([]);

  // The period links: 90 days takes in the visit 50 days ago.
  await (await hydrated(page.getByRole('link', { name: '90 days' }))).click();
  await expect(page).toHaveURL(/\/reports\?days=90$/);
  await expect(page.getByRole('link', { name: '90 days' })).toHaveAttribute('aria-current', 'page');
  await expect(revenue.getByTestId('report-revenue')).toHaveText('$135');
  await expect(page.getByText('Booked revenue · 3 visits')).toBeVisible();
});
