import { expect, type Page, test } from '@playwright/test';

/** What every approach answers for visits 123, 456, 789, 101, 102 and 103. */
const EXPECTED = ['Allowed', 'Denied', 'Denied', 'Denied', 'Allowed', 'Allowed'];
const VISITS = ['123', '456', '789', '101', '102', '103'];
const COLUMNS = [
  'Visit',
  'The rule',
  'Dirty enforcement code',
  'Complex policy code',
  'Data manipulation',
  'Foreign-key conditions',
];

/** Fails the test on any console error, uncaught exception, failed request or error response. */
function watchForErrors(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('requestfailed', (req) => problems.push(`request failed: ${req.url()}`));
  page.on('response', (res) => {
    if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });
  return problems;
}

const results = (page: Page) => page.locator('#results').getByRole('table');
const card = (page: Page, id: string) => page.locator(`section#${id}`);

/** The result cells of one visit's row in the results table, the rule's column first. */
const resultRow = (page: Page, visit: string) =>
  results(page)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: `Visit ${visit}`, exact: true }) })
    .getByRole('cell');

test('runs all four approaches and each one agrees with the rule', async ({ page }) => {
  const problems = watchForErrors(page);
  await page.goto('/');
  await expect(page).toHaveTitle('Fine-grained authorization tradeoffs');
  await expect(results(page).getByRole('columnheader')).toHaveText(COLUMNS);

  await page.getByRole('button', { name: 'Run all four' }).click();
  await expect(page).toHaveURL(/#results$/);
  for (const [i, visit] of VISITS.entries()) {
    const expected = EXPECTED[i] ?? '';
    await expect(resultRow(page, visit), `visit ${visit}`).toHaveText(Array(5).fill(expected));
  }
  await expect(page.getByText('not run')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the dirty enforcement code card shows which question denied each visit', async ({ page }) => {
  await page.goto('/');
  await card(page, 'flat').getByRole('button', { name: 'Run' }).click();
  await expect(page).toHaveURL(/#flat$/);
  const row = (visit: string) =>
    card(page, 'flat')
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: `Visit ${visit}`, exact: true }) });
  await expect(row('456')).toContainText('visit 456: deny');
  await expect(row('789')).toContainText('diagnosis y2777: deny');
  await expect(row('101')).toContainText('practitioner 999999: deny');
  await expect(row('123').getByRole('cell').last()).toHaveText('Allowed');
});

test('the data manipulation card lists the derived roles', async ({ page }) => {
  await page.goto('/');
  await card(page, 'graph').getByRole('button', { name: 'Run' }).click();
  await expect(page).toHaveURL(/#graph$/);
  await expect(card(page, 'graph')).toContainText('practitioner_visit_user: deny');
  await expect(card(page, 'graph').getByRole('cell', { name: 'Denied' })).toHaveCount(3);
});

test('the JSON API runs one approach and reports it', async ({ request }) => {
  const run = await request.post('/api/run/foreign-key');
  expect(run.status()).toBe(200);
  const body = (await run.json()) as { result: { decisions: { allowed: boolean }[] } };
  expect(body.result.decisions.map((d) => (d.allowed ? 'Allowed' : 'Denied'))).toEqual(EXPECTED);

  const unknown = await request.post('/api/run/nope');
  expect(unknown.status()).toBe(404);
});
