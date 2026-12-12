import { expect, type Page, test } from '@playwright/test';

/** What the committed policy (policy/*.cedar) answers, with {"published": true} as the body. */
const MATRIX: Record<string, string[]> = {
  'admin@blog.app': ['200 Allowed', '200 Allowed', '200 Allowed', '200 Allowed'],
  'senior_writer@blog.app': ['200 Allowed', '200 Allowed', '200 Allowed', '403 Denied'],
  'writer@blog.app': ['200 Allowed', '200 Allowed', '200 Allowed', '403 Denied'],
  'user@blog.app': ['200 Allowed', '403 Denied', '403 Denied', '403 Denied'],
};

/** Collects console errors and failed requests, except the 403s a denied request answers. */
function watchProblems(page: Page) {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('status of 403')) {
      problems.push(`console: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('requestfailed', (req) => problems.push(`request failed: ${req.url()}`));
  page.on('response', (res) => {
    if (res.status() >= 400 && res.status() !== 403) {
      problems.push(`HTTP ${res.status()}: ${res.request().method()} ${res.url()}`);
    }
  });
  return problems;
}

test('the page lists the policies OPAL loaded into the Cedar agent', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Blog API with Cedar and OPAL');
  await expect(page.locator('#policies figcaption')).toHaveText([
    'admin.cedar',
    'user.cedar',
    'writer.cedar',
  ]);
  await expect(page.locator('#policies figure').filter({ hasText: 'writer.cedar' })).toContainText(
    'principal in Role::"writer"',
  );
  expect(problems).toEqual([]);
});

test('a writer may post an article but not delete one', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/');
  const responses = page.getByRole('list', { name: 'Responses' }).locator('li');

  await page.getByRole('combobox', { name: 'User' }).selectOption('writer@blog.app');
  await page.getByRole('combobox', { name: 'Request' }).selectOption('POST /article/2');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(responses.first()).toHaveText(
    'POST /article/2 as writer@blog.app: 200 Article created',
  );
  await expect(responses.first()).toHaveAttribute('data-allowed', 'true');

  await page.getByRole('combobox', { name: 'Request' }).selectOption('DELETE /article/2');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(responses.first()).toHaveText(
    'DELETE /article/2 as writer@blog.app: 403 Access Denied',
  );
  await expect(responses.first()).toHaveAttribute('data-allowed', 'false');
  await expect(responses).toHaveCount(2);
  expect(problems).toEqual([]);
});

test('every user and request answers as the policy says', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Run every combination' }).click();
  const rows = page.locator('#matrix tbody tr');
  await expect(rows).toHaveCount(Object.keys(MATRIX).length);
  for (const [user, cells] of Object.entries(MATRIX)) {
    const row = rows.filter({ has: page.getByRole('rowheader', { name: user, exact: true }) });
    await expect(row.locator('td')).toHaveText(cells);
  }
  await expect(page.locator('#status')).toBeEmpty();
  expect(problems).toEqual([]);
});
