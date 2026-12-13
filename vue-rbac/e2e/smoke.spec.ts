// Walks an order from the cart to delivery, each page acting as its own demo user, then switches
// the pages to users whose roles do not allow the action and checks that the server refuses them,
// against the mock PDP (playwright.config.ts). Any console error, uncaught exception, failed
// request or error response in the browser fails the test that caused it, except the 403s a deny
// test expects.
import { test as base, expect, type Page } from '@playwright/test';

const test = base.extend<{ expectDenials: boolean; browserProblems: string[] }>({
  expectDenials: [false, { option: true }],
  browserProblems: [
    async ({ page, expectDenials }, use) => {
      const problems: string[] = [];
      const denied = (status: number) => expectDenials && status === 403;
      page.on('console', (message) => {
        const text = message.text();
        if (message.type() !== 'error') return;
        // Chromium logs every 4xx answer to fetch as a console error.
        if (expectDenials && text.includes('status of 403')) return;
        problems.push(`console error: ${text}`);
      });
      page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`));
      page.on('requestfailed', (request) =>
        problems.push(
          `failed: ${request.method()} ${request.url()} ${request.failure()?.errorText}`,
        ),
      );
      page.on('response', (response) => {
        if (response.status() >= 400 && !denied(response.status())) {
          problems.push(
            `HTTP ${response.status()}: ${response.request().method()} ${response.url()}`,
          );
        }
      });
      await use(problems);
      expect(problems, 'the browser reported errors').toEqual([]);
    },
    { auto: true },
  ],
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
/** The open tab's panel. Closed panels stay in the DOM, so page-wide text matches them too. */
const panel = (page: Page, name: string) => page.getByRole('tabpanel', { name, exact: true });
const DENIED = 'You are not permitted to perform this action.';

/** Opens `path` and waits until the page has loaded the orders as its user. */
async function open(page: Page, path: string): Promise<void> {
  const loaded = page.waitForResponse((r) => r.url().endsWith('/api/orders') && r.ok());
  await page.goto(path);
  await loaded;
}

/** Picks another user in the page's Acting as list. */
async function actAs(page: Page, user: string): Promise<void> {
  const loaded = page.waitForResponse(
    (r) => r.url().endsWith('/api/orders') && r.request().headers()['user'] === user,
  );
  await page.getByRole('combobox', { name: 'Acting as' }).click();
  await page.getByRole('option', { name: user, exact: true }).click();
  await loaded;
}

async function placeOrder(page: Page, meals: string[]): Promise<void> {
  await open(page, '/customer');
  for (const meal of meals) await button(page, `Add ${meal}`).click();
  await button(page, 'Order Now').click();
  await expect(page.getByText('Order Placed')).toBeVisible();
}

// The README's walk through, in order: each step depends on the order the one before changed.
test.describe('an order from cart to delivery', () => {
  test.describe.configure({ mode: 'serial' });

  test('customer1 fills the cart and orders, and has no staff controls', async ({ page }) => {
    await open(page, '/customer');
    await expect(page.getByRole('combobox', { name: 'Acting as' })).toHaveText('customer1');
    const cart = panel(page, 'Cart');

    await button(page, 'Add Margherita pizza').click();
    await button(page, 'Add Margherita pizza').click();
    await button(page, 'Add Garlic bread').click();
    await expect(cart.getByText('(x2)')).toBeVisible();
    await expect(cart.getByText('280 💵', { exact: true })).toBeVisible();

    await button(page, 'Order Now').click();
    await expect(page.getByText('Order Placed')).toBeVisible();
    await expect(cart.getByText('Empty Cart. Add Meals.')).toBeVisible();

    await tab(page, 'Orders').click();
    const orders = panel(page, 'Orders');
    await expect(orders.getByRole('heading', { name: 'Order #1' })).toBeVisible();
    await expect(orders.getByText('customer1', { exact: true })).toBeVisible();
    for (const name of ['Fulfill', 'Deliver', 'Assign']) {
      await expect(button(page, name)).toHaveCount(0);
    }
  });

  test('vendor1 fulfills the order', async ({ page }) => {
    await open(page, '/vendor');
    await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
    await expect(button(page, 'Deliver')).toHaveCount(0);
    await expect(button(page, 'Assign')).toHaveCount(0);

    await button(page, 'Fulfill').click();
    await expect(page.getByText('Order Fulfilled')).toBeVisible();
    await expect(button(page, 'Fulfill')).toHaveCount(0);
  });

  test('vendor1 creates and deletes a meal', async ({ page }) => {
    await open(page, '/vendor');
    await tab(page, 'Meals').click();

    await page.getByLabel('Name').fill('Tiramisu');
    await page.getByLabel('Price').fill('55');
    await button(page, 'Create').click();
    await expect(page.getByText('Meal Created')).toBeVisible();
    await button(page, 'Delete Tiramisu').click();
    await expect(button(page, 'Delete Tiramisu')).toHaveCount(0);
  });

  test('admin1 assigns rider1 to the order', async ({ page }) => {
    await open(page, '/admin');
    await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();

    await page.getByLabel('Rider', { exact: true }).fill('rider1');
    await button(page, 'Assign').click();
    await expect(page.getByText('Assigned Rider')).toBeVisible();
    await expect(button(page, 'Assign')).toHaveCount(0);
  });

  test('rider1 delivers the order', async ({ page }) => {
    await open(page, '/rider');
    await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
    await expect(button(page, 'Fulfill')).toHaveCount(0);
    await expect(button(page, 'Assign')).toHaveCount(0);

    await button(page, 'Deliver').click();
    await expect(page.getByText('Order Delivered')).toBeVisible();
    await expect(page.getByText('Delivered Time:').locator('..')).toContainText('Just now');
  });
});

// The page still shows the buttons of its role; Permit, in the server, refuses the other user.
test.describe('a page acting as a user whose role does not allow the action', () => {
  test.use({ expectDenials: true });
  test.describe.configure({ mode: 'serial' });

  test('the Rider page as customer1 cannot deliver', async ({ page }) => {
    await placeOrder(page, ['Garlic bread']);
    await open(page, '/rider');
    await actAs(page, 'customer1');

    await button(page, 'Deliver').first().click();
    await expect(page.getByText(DENIED)).toBeVisible();
    await expect(page.getByText('Order Delivered')).toHaveCount(0);
  });

  test('the Admin page as vendor1 cannot assign a rider', async ({ page }) => {
    await open(page, '/admin');
    await actAs(page, 'vendor1');

    await page.getByLabel('Rider', { exact: true }).first().fill('rider1');
    await button(page, 'Assign').first().click();
    await expect(page.getByText(DENIED)).toBeVisible();
  });

  test('the Vendor page as customer1 cannot create a meal', async ({ page }) => {
    await open(page, '/vendor');
    await actAs(page, 'customer1');
    await tab(page, 'Meals').click();

    await page.getByLabel('Name').fill('Tiramisu');
    await page.getByLabel('Price').fill('55');
    await button(page, 'Create').click();
    await expect(page.getByText(DENIED)).toBeVisible();
    await expect(button(page, 'Delete Tiramisu')).toHaveCount(0);
  });
});

test.describe('the API, called directly', () => {
  const denied = [
    { user: 'rider1', method: 'POST', path: '/api/orders' },
    { user: 'customer1', method: 'POST', path: '/api/meals' },
    { user: 'vendor1', method: 'POST', path: '/api/order/1/deliver' },
    { user: 'rider1', method: 'POST', path: '/api/order/1/fulfill' },
  ] as const;

  for (const { user, method, path } of denied) {
    test(`answers 403 to ${user} on ${method} ${path}`, async ({ request }) => {
      const response = await request.fetch(path, { method, headers: { user }, data: {} });
      expect(response.status()).toBe(403);
    });
  }

  test('answers 200 to rider1 on GET /api/meals', async ({ request }) => {
    const response = await request.get('/api/meals', { headers: { user: 'rider1' } });
    expect(response.status()).toBe(200);
  });
});
