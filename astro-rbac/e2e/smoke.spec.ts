/**
 * Browser smoke test of the blog in Chromium at 1440×900, against the mock PDP: an Employee reads
 * but may not edit or delete, and after the role changes to Admin (as the blog post does in
 * Permit's Directory) both work. Fails on any browser error the test doesn't expect.
 */
import { expect, test as base, type Page } from '@playwright/test';
import { setPdpMode } from '#e2e/pdp';

const TITLES = ['first blog', 'second blog', 'third blog', 'fourth blog'];

const test = base.extend<{ problems: string[] }>({
  problems: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text());
    });
    page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`));
    page.on('requestfailed', (request) => problems.push(`failed: ${request.url()}`));
    await use(problems);
  },
});

function card(page: Page, title: string) {
  return page.getByRole('article', { name: title });
}

async function expectAllImagesLoaded(page: Page): Promise<void> {
  const widths = await page
    .locator('img')
    .evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth));
  expect(widths.length).toBeGreaterThan(0);
  for (const width of widths) expect(width).toBeGreaterThan(0);
}

test('an employee reads posts but may not edit or delete them', async ({ page, problems }) => {
  await setPdpMode('employee');
  await page.goto('/');
  await expect(page.getByText('Signed in as blog-user@example.com')).toBeVisible();
  for (const title of TITLES) await expect(card(page, title)).toBeVisible();
  await expectAllImagesLoaded(page);

  await page.getByRole('button', { name: 'Delete post: second blog' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Permit denied delete to blog-user: "second blog" is unchanged.',
  );
  await expect(card(page, 'second blog')).toBeVisible();

  await page.getByRole('button', { name: 'Edit post: first blog' }).click();
  await page.getByRole('textbox', { name: 'New title' }).fill('renamed blog');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Permit denied update to blog-user: "first blog" is unchanged.',
  );
  await expect(card(page, 'first blog')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'New title' })).toHaveCount(0);

  await card(page, 'third blog').getByRole('link', { name: 'Read post' }).click();
  await expect(page).toHaveURL(/\/blog\/third$/);
  await expect(page.getByRole('heading', { level: 1, name: 'third blog' })).toBeVisible();
  await expect(page.getByText('by editor@example.com • 11/20/2022')).toBeVisible();
  await expectAllImagesLoaded(page);
  expect(problems).toEqual([]);
});

test('after the role changes to admin, edit and delete work', async ({ page, problems }) => {
  await setPdpMode('employee');
  await page.goto('/');
  await expect(card(page, 'first blog')).toBeVisible();
  // The role changes in Permit while the page is open; the next check sees it.
  await setPdpMode('admin');

  await page.getByRole('button', { name: 'Edit post: first blog' }).click();
  await page.getByRole('textbox', { name: 'New title' }).fill('My first post');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Permit allowed update: "first blog" is now "My first post".',
  );
  await expect(card(page, 'My first post')).toBeVisible();

  await page.getByRole('button', { name: 'Delete post: fourth blog' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Permit allowed delete: "fourth blog" is deleted.',
  );
  await expect(card(page, 'fourth blog')).toHaveCount(0);
  await expect(page.getByRole('article')).toHaveCount(3);
  expect(problems).toEqual([]);
  await setPdpMode('employee');
});

test('a user with no role gets a 403 page', async ({ page }) => {
  await setPdpMode('no-role');
  const response = await page.goto('/');
  expect(response?.status()).toBe(403);
  await expect(page.getByRole('heading', { name: 'Not permitted' })).toBeVisible();
  await setPdpMode('employee');
});

test('the list says so when the PDP gives no answer', async ({ page, problems }) => {
  await setPdpMode('employee');
  await page.goto('/');
  await setPdpMode('error');
  await page.getByRole('button', { name: 'Delete post: first blog' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'No decision from Permit (the permission check failed: the PDP gave no answer). ' +
      'Nothing changed.',
  );
  await expect(card(page, 'first blog')).toBeVisible();
  expect(problems).toEqual([
    'Failed to load resource: the server responded with a status of 502 (Bad Gateway)',
  ]);
  await setPdpMode('employee');
});
