import { expect, type Page, test } from '@playwright/test';

const OK = '200 OK';
const NO = '403 Forbidden';
const OUT = '401 Unauthorized';

/** The table as the blog post's policy answers it: Admin, Writer, Approved writer, Commenter, none. */
const MATRIX: readonly (readonly [string, ...string[]])[] = [
  ['GET /post', OK, OK, OK, OK, OK],
  ['POST /post {"published": false}', OK, OK, OK, NO, OUT],
  ['POST /post {"published": true}', OK, NO, OK, NO, OUT],
  ['PUT /post/1', OK, OK, OK, NO, OUT],
  ['DELETE /post/1', OK, OK, OK, NO, OUT],
  ['POST /author', OK, NO, NO, NO, OUT],
  ['PUT /author/1', OK, NO, NO, NO, OUT],
  ['DELETE /author/1', OK, NO, NO, NO, OUT],
  ['POST /comment', OK, NO, NO, OK, OUT],
  ['PUT /comment/1', OK, NO, NO, NO, OUT],
  ['DELETE /comment/1', OK, NO, NO, NO, OUT],
];

/**
 * Collects page errors and console errors. The browser logs each 401 and 403 the page asks for on
 * purpose; those are left out.
 */
function watchProblems(page: Page) {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/status of 40[13]/.test(msg.text()))
      problems.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('requestfailed', (req) => problems.push(`request failed: ${req.url()}`));
  return problems;
}

async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}

test('the table shows what the API answers each demo user', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Blog API with Permit');
  await expect(page.locator('#matrix thead th')).toHaveText([
    'Request',
    'Adminadmin',
    'Writerwriter',
    'Approved writerwriter, approved',
    'Commentercommenter',
    'No tokensigned out',
  ]);
  const rows = page.locator('#matrix tbody tr');
  await expect(rows).toHaveCount(MATRIX.length);
  for (const [i, [request, ...cells]] of MATRIX.entries()) {
    const row = rows.nth(i);
    await expect(row.locator('th')).toHaveText(request);
    await expect(row.locator('td')).toHaveText(cells);
  }
  await expect(page.locator('#matrix td.allowed')).toHaveCount(23);
  await expect(page.locator('#matrix td.denied')).toHaveCount(32);
  await expect(page.locator('#matrix td.error')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a writer may create an unpublished post but not publish one', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page);
  const form = page.locator('#request-form');
  const result = page.locator('#result');
  await form.getByLabel('User').selectOption({ label: 'Writer' });
  await form.getByLabel('Method').selectOption('POST');
  await form.getByLabel('Path').selectOption('/post');

  await form.getByLabel('Body').selectOption({ label: '{"published": true}' });
  await form.getByRole('button', { name: 'Send' }).click();
  await expect(result).toHaveClass('denied');
  await expect(page.locator('#result-request')).toHaveText(
    'Writer: POST /post {"published": true}',
  );
  await expect(page.locator('#result-status')).toHaveText(NO);

  await form.getByLabel('Body').selectOption({ label: '{"published": false}' });
  await form.getByRole('button', { name: 'Send' }).click();
  await expect(result).toHaveClass('allowed');
  await expect(page.locator('#result-status')).toHaveText(OK);
  await expect(page.locator('#result-body')).toHaveText('{"hello":"Authenticated"}');
  expect(problems).toEqual([]);
});

test('without a token a write is a 401', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page);
  const form = page.locator('#request-form');
  await form.getByLabel('User').selectOption({ label: 'No token' });
  await form.getByLabel('Method').selectOption('DELETE');
  await form.getByLabel('Path').selectOption('/comment/1');
  await form.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('#result')).toHaveClass('denied');
  await expect(page.locator('#result-status')).toHaveText(OUT);
  expect(problems).toEqual([]);
});
