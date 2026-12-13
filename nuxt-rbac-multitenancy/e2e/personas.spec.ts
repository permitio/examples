// The demo's walk-through (README.md, "The personas") in a browser: each persona opens its pages,
// sees what its role in the current city allows, and is allowed or denied (a 403 and a "Denied by
// Permit" toast) as the policy says. Every test also fails on a browser console error or a failed
// request it did not expect.
import { expect, test, type Page } from '@playwright/test';

/** The tests build on each other: the order placed by the first is fulfilled and delivered later. */
test.describe.configure({ mode: 'serial' });

/** What went wrong in the browser while a test ran. */
interface Watch {
  consoleErrors: string[];
  denied: string[];
  failed: string[];
}

function watch(page: Page): Watch {
  const seen: Watch = { consoleErrors: [], denied: [], failed: [] };
  page.on('console', (message) => {
    // The browser logs each 4xx answer as a console error; those are checked as responses.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      seen.consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => seen.consoleErrors.push(error.message));
  page.on('requestfailed', (request) => seen.failed.push(`${request.method()} ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() < 400) return;
    const call = `${response.request().method()} ${new URL(response.url()).pathname}`;
    if (response.status() === 403) seen.denied.push(call);
    else seen.failed.push(`${response.status()} ${call}`);
  });
  return seen;
}

/** Fails the test unless the browser saw no errors and exactly these denials and failures. */
function expectClean(seen: Watch, denied: string[] = [], failed: string[] = []): void {
  expect(seen.consoleErrors, 'browser console errors').toEqual([]);
  expect(seen.failed, 'failed requests').toEqual(failed);
  expect(seen.denied, 'requests Permit denied').toEqual(denied);
}

/**
 * Opens `path` as `user` in `city`. The sidebar's Manage dialog keeps both in cookies, so setting
 * them is all it takes. Waits until Vue has hydrated the server-rendered page: a field filled
 * before that loses its value.
 */
async function openAs(page: Page, user: string, city: 'california' | 'washington', path: string) {
  const url = test.info().project.use.baseURL ?? '';
  await page.context().addCookies([
    { name: 'food-delivery-user', value: user, url },
    { name: 'food-delivery-city', value: city, url },
  ]);
  const seen = watch(page);
  await page.goto(path);
  await page.waitForFunction(() => '__vue_app__' in (document.querySelector('#__nuxt') ?? {}));
  return seen;
}

const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('alert').filter({ hasText: text });

/** An order's panel in the Orders list. */
const order = (page: Page, id: number) =>
  page
    .locator('.p-accordionpanel')
    .filter({ has: page.getByRole('heading', { name: `Order #${id}`, exact: true }) });

/** Waits for the `count`th "Denied by Permit" toast on this page. */
async function expectDenied(page: Page, count = 1) {
  await expect(toast(page, 'Denied by Permit')).toHaveCount(count);
}

test("customer1 orders from California's menu", async ({ page }) => {
  const seen = await openAs(page, 'customer1', 'california', '/customer');

  await expect(page.getByText('Empty cart. Add meals.')).toBeVisible();
  await expect(page.getByText('Margherita pizza', { exact: true })).toBeVisible();
  await expect(page.getByText('Pepperoni pizza', { exact: true })).toBeVisible();
  await expect(page.getByText('Clam chowder')).toHaveCount(0);

  await page.getByRole('button', { name: 'Add Margherita pizza' }).click();
  await page.getByRole('button', { name: 'Add Pepperoni pizza' }).click();
  await expect(page.getByText('310 💵')).toBeVisible();
  await page.getByRole('button', { name: 'Order Now' }).click();
  await expect(toast(page, 'Order #1 placed.')).toBeVisible();

  await page.getByRole('tab', { name: 'Orders' }).click();
  await expect(order(page, 1).getByText('310 💵').first()).toBeVisible();
  expectClean(seen);
});

test('customer1 may not fulfill orders or create meals (RBAC)', async ({ page }) => {
  const seen = await openAs(page, 'customer1', 'california', '/vendor');

  await order(page, 1).getByRole('button', { name: 'Fulfill' }).click();
  await expectDenied(page);

  await page.getByRole('tab', { name: 'Meals' }).click();
  await page.getByLabel('Name').fill('Burrito bowl');
  await page.getByLabel('Price').fill('75');
  await page.getByRole('button', { name: 'Create' }).click();
  await expectDenied(page, 2);
  await expect(page.getByText('Burrito bowl', { exact: true })).toHaveCount(0);
  expectClean(seen, ['POST /order/1/fulfill', 'POST /meals']);
});

test('customer1 has no role in Washington, so nothing loads there (multitenancy)', async ({
  page,
}) => {
  const seen = await openAs(page, 'customer1', 'washington', '/customer');

  await expect(page.getByText(/Could not load the menu in washington/)).toBeVisible();
  await page.getByRole('tab', { name: 'Orders' }).click();
  await expect(page.getByText(/Could not load the orders in washington/)).toBeVisible();
  // The page is rendered on the server, so the browser itself sends no denied request.
  expectClean(seen);
});

test("customer2 sees only Washington's menu and orders (multitenancy)", async ({ page }) => {
  const seen = await openAs(page, 'customer2', 'washington', '/customer');

  await expect(page.getByText('Clam chowder', { exact: true })).toBeVisible();
  await expect(page.getByText('Margherita pizza')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Orders' }).click();
  await expect(page.getByText('No orders yet.')).toBeVisible();
  expectClean(seen);
});

test('vendor1 fulfills the order and manages the menu (RBAC)', async ({ page }) => {
  const seen = await openAs(page, 'vendor1', 'california', '/vendor');

  await order(page, 1).getByRole('button', { name: 'Fulfill' }).click();
  await expect(toast(page, 'Order 1 fulfilled')).toBeVisible();
  await expect(order(page, 1).getByRole('button', { name: 'Fulfill' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Meals' }).click();
  await page.getByLabel('Name').fill('Burrito bowl');
  await page.getByLabel('Price').fill('75');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(toast(page, 'Burrito bowl added to the menu')).toBeVisible();
  await page.getByRole('button', { name: 'Delete Burrito bowl' }).click();
  await expect(toast(page, 'Burrito bowl removed from the menu')).toBeVisible();
  await expect(page.getByText('Burrito bowl', { exact: true })).toHaveCount(0);
  expectClean(seen);
});

test('rider1 may not assign riders (RBAC)', async ({ page }) => {
  const seen = await openAs(page, 'rider1', 'california', '/rider');

  await order(page, 1).getByLabel('Rider').fill('rider1');
  await order(page, 1).getByRole('button', { name: 'Assign' }).click();
  await expectDenied(page);
  expectClean(seen, ['POST /order/1/assign-rider']);
});

test("admin1 may not assign Washington's rider in California, and assigns rider1", async ({
  page,
}) => {
  const seen = await openAs(page, 'admin1', 'california', '/admin');

  await order(page, 1).getByLabel('Rider').fill('rider2');
  await order(page, 1).getByRole('button', { name: 'Assign' }).click();
  await expect(toast(page, 'rider2 may not deliver orders in california')).toBeVisible();

  await order(page, 1).getByLabel('Rider').fill('rider1');
  await order(page, 1).getByRole('button', { name: 'Assign' }).click();
  await expect(toast(page, 'rider1 assigned to order 1')).toBeVisible();
  await expect(order(page, 1).getByRole('button', { name: 'Assign' })).toHaveCount(0);
  expectClean(seen, [], ['400 POST /order/1/assign-rider']);
});

test('rider1 delivers the order (RBAC)', async ({ page }) => {
  const seen = await openAs(page, 'rider1', 'california', '/rider');

  await order(page, 1).getByRole('button', { name: 'Deliver' }).click();
  await expect(toast(page, 'Order 1 delivered')).toBeVisible();
  await expect(order(page, 1).getByRole('button', { name: 'Deliver' })).toHaveCount(0);
  expectClean(seen);
});

test('the Manage dialog grants rider2 a role in California, and the orders load', async ({
  page,
}) => {
  const seen = await openAs(page, 'rider2', 'california', '/rider');
  await expect(page.getByText(/Could not load the orders in california/)).toBeVisible();

  await page.getByRole('button', { name: 'Manage' }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage User' });
  await expect(dialog.getByLabel('User ID')).toHaveValue('rider2');
  await dialog.getByRole('combobox').last().click();
  await page.getByRole('option', { name: 'rider', exact: true }).click();
  await dialog.getByRole('button', { name: 'Grant' }).click();
  await expect(toast(page, 'Role rider granted to rider2 in california')).toBeVisible();

  await page.reload();
  await expect(order(page, 1)).toBeVisible();
  expectClean(seen);
});
