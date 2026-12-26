// The walk through the demo, in order: each demo user sees the categories and controls their
// roles give them, a new document follows its category's roles, and a member an admin adds gets
// access at once. The mock Permit decides from the same policy the setup script writes.
import { expect, type Page, type Request, test } from '@playwright/test';

const errors: string[] = [];

test.beforeEach(({ page }) => {
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
});

test.afterEach(() => {
  expect(errors).toEqual([]);
  errors.length = 0;
});

async function signInAs(page: Page, user: string, path = '/') {
  await page.goto(path);
  await page.getByLabel('Signed in as').selectOption(user);
}

const flag = (page: Page, action: string) => page.locator(`[data-flag="${action}"]`);

test('the admin lists both categories', async ({ page }) => {
  await signInAs(page, 'admin@example.com');
  await expect(page.getByTestId('category-card')).toHaveCount(2);
  await expect(page.getByTestId('locked-category')).toHaveCount(0);
  await expect(page.getByText('2 of 2 categories open to you')).toBeVisible();
});

test('a viewer reads HR documents but cannot change them, and Finance is closed', async ({
  page,
}) => {
  await signInAs(page, 'emma@example.com');
  await expect(page.getByTestId('category-card')).toHaveText(/HR Documents/);
  await expect(page.getByTestId('locked-category')).toHaveText(/Finance Documents/);

  await page.getByRole('link', { name: 'View Documents' }).click();
  await expect(page.getByRole('heading', { name: 'HR Documents' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read Employee Salaries' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Employee Salaries' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create Document' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add Member' })).toHaveCount(0);
  await expect(flag(page, 'create-document')).toHaveAttribute('data-on', 'false');

  await page.getByRole('button', { name: 'Read Employee Salaries' }).click();
  await expect(page.getByRole('dialog')).toContainText('Salary information for every team.');
  await page.keyboard.press('Escape');

  await page.goto('/categories/finance');
  await expect(page.getByRole('alert')).toContainText(
    "You don't have access to view documents in this category",
  );
});

test('switching users while the page still loads shows the new user its own flags', async ({
  page,
}) => {
  // The admin's document list arrives after the switch to Lisa, so the admin's document flags
  // would load after Lisa's flags. They must not replace them.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const documents = '**/api/categories/finance/documents';
  const isAdmins = (request: Request) => request.headers()['user-id'] === 'admin@example.com';
  await page.route(documents, async (route) => {
    if (isAdmins(route.request())) await held;
    await route.continue();
  });
  const adminDocuments = page.waitForRequest(documents);
  await page.goto('/categories/finance');
  await expect(page.getByLabel('Signed in as')).toHaveValue('admin@example.com');
  await adminDocuments;
  await page.getByLabel('Signed in as').selectOption('lisa@example.com');
  await expect(page.getByRole('button', { name: 'Edit Budget Report 2024' })).toBeVisible();

  const late = page.waitForResponse((response) => isAdmins(response.request()));
  release();
  await (await late).finished();
  // The page would now ask for the admin's flags. The same request, sent and answered after that
  // moment, shows that such an answer has had its time to arrive.
  await page.evaluate(async () => {
    const body = JSON.stringify({ resourcesAndActions: [{ action: 'x', resource: 'Category:x' }] });
    const headers = { 'Content-Type': 'application/json' };
    for (let i = 0; i < 2; i++) {
      await fetch('/api/permissions?user=lisa@example.com', { method: 'POST', headers, body });
    }
  });
  await expect(flag(page, 'create-document')).toHaveAttribute('data-on', 'true');
  await expect(flag(page, 'manage-members')).toHaveAttribute('data-on', 'false');
  await expect(page.getByRole('button', { name: 'Add Member' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit Budget Report 2024' })).toBeVisible();
});

test('switching back waits for fresh flags before showing admin controls', async ({ page }) => {
  await signInAs(page, 'admin@example.com', '/categories/finance');
  const add = page.getByRole('button', { name: 'Add Member' });
  await expect(add).toBeVisible();

  let release = () => {};
  const pending = new Promise<void>((resolve) => (release = resolve));
  const permissions = '**/api/permissions?**';
  await page.route(permissions, async (route) => {
    await pending;
    await route.continue();
  });
  try {
    for (const user of ['lisa@example.com', 'admin@example.com']) {
      const requested = page.waitForRequest(permissions);
      await page.getByLabel('Signed in as').selectOption(user);
      await requested;
    }
    await expect(page.getByText('Loading permissions...')).toBeVisible();
    await expect(add).toHaveCount(0);
  } finally {
    release();
  }
  await expect(add).toBeVisible();
});

test('an editor creates and edits documents in Finance only', async ({ page }) => {
  await signInAs(page, 'lisa@example.com', '/categories/finance');
  await expect(flag(page, 'create-document')).toHaveAttribute('data-on', 'true');
  await expect(flag(page, 'manage-members')).toHaveAttribute('data-on', 'false');
  await expect(page.getByRole('button', { name: 'Add Member' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Create Document' }).click();
  await page.getByLabel('Name').fill('Q3 plan');
  await page.getByLabel('Content').fill('Targets for the third quarter.');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  // The new document's flags come from its parent category: Lisa may edit it at once.
  await expect(page.getByRole('button', { name: 'Edit Q3 plan' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Budget Report 2024' }).click();
  await page.getByLabel('Content').fill('Budget details, revised by Lisa.');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('cell', { name: 'Budget details, revised by Lisa.' })).toBeVisible();

  await page.goto('/categories/hr');
  await expect(page.getByRole('alert')).toContainText("You don't have access");
});

test('a newcomer sees no categories until an admin adds them', async ({ page }) => {
  await signInAs(page, 'john@example.com');
  await expect(page.getByTestId('locked-category')).toHaveCount(2);
  await expect(page.getByText('0 of 2 categories open to you')).toBeVisible();

  await signInAs(page, 'admin@example.com', '/categories/finance');
  await page.getByRole('button', { name: 'Add Member' }).click();
  await page.getByLabel('User').selectOption('john@example.com');
  await page.getByLabel('Role').selectOption('Viewer');
  await page.getByRole('button', { name: 'Assign role' }).click();
  await expect(page.getByRole('status')).toHaveText('john@example.com is now Viewer of finance.');
  await page.keyboard.press('Escape');

  await signInAs(page, 'john@example.com', '/categories/finance');
  await expect(page.getByRole('button', { name: 'Read Q3 plan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Q3 plan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create Document' })).toHaveCount(0);
});

test('a failed permission request shows the reason and no controls', async ({ page }) => {
  await page.route('**/api/permissions?**', (route) =>
    route.fulfill({ status: 502, json: { error: 'Permit could not check.' } }),
  );
  const reason = 'Bulk permission request failed with HTTP 502.';
  await signInAs(page, 'admin@example.com');
  await expect(page.getByText(reason)).toBeVisible();
  await expect(page.getByTestId('category-card')).toHaveCount(0);
  await expect(page.getByText('categories open to you')).toHaveCount(0);

  await page.goto('/categories/finance');
  await expect(page.getByRole('alert')).toContainText(reason);
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);
  // Chromium logs each 502. Nothing else may be in the console.
  expect(errors.filter((text) => !text.includes('status of 502'))).toEqual([]);
  errors.length = 0;
});

test('a narrow screen shows the current user and every button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, 'admin@example.com', '/categories/finance');
  for (const name of [
    'Add Member',
    'Create Document',
    'Read Budget Report 2024',
    'Edit Budget Report 2024',
  ]) {
    await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  }
  // Wide enough for "Ada Admin (admin@example.com)".
  const switcher = await page.getByLabel('Signed in as').boundingBox();
  expect(switcher?.width).toBeGreaterThan(240);
});
