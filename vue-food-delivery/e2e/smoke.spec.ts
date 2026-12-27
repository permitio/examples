// Opens every page as every demo user and checks that each sees what the policy lets them do and
// nothing else, against the mock PDP (playwright.config.ts). Any console error, uncaught exception,
// failed request or error response in the browser fails the test that caused it.
import { test as base, expect, type Page } from '@playwright/test';
import { isAllowed } from '#e2e/pdp-decisions';

const test = base.extend<{ browserProblems: string[] }>({
  browserProblems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`));
      page.on('requestfailed', (request) =>
        problems.push(
          `failed: ${request.method()} ${request.url()} ${request.failure()?.errorText}`,
        ),
      );
      page.on('response', (response) => {
        if (response.status() >= 400) {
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

/** Every action and resource the UI checks (src/stores/abilities.ts), as the sidebar lists them. */
const UI_CHECKS = [
  ['create', 'Meal'],
  ['read', 'Meal'],
  ['delete', 'Meal'],
  ['create', 'Order'],
  ['read', 'Order'],
  ['fulfill', 'Order'],
  ['assign-rider', 'Order'],
  ['deliver', 'Order'],
] as const;

const USERS = ['customer1', 'vendor1', 'rider1', 'admin1'] as const;
type User = (typeof USERS)[number];

const abilitiesLoaded = (page: Page, user: User) =>
  page.waitForResponse(
    (response) => response.url().endsWith(`/api/abilities?user=${user}`) && response.ok(),
  );

/** Opens `path` as `user` (the user switcher keeps its choice in localStorage). */
async function openAs(page: Page, user: User, path: string): Promise<void> {
  await page.addInitScript((key) => localStorage.setItem('food-delivery-user', key), user);
  const loaded = abilitiesLoaded(page, user);
  await page.goto(path);
  await loaded;
  await expectSidebar(page, user);
}

/** The sidebar marks each UI check allowed or denied, as the PDP answered for `user`. */
async function expectSidebar(page: Page, user: User): Promise<void> {
  await expect(page.getByRole('heading', { name: `What ${user} may do` })).toBeVisible();
  for (const [action, resource] of UI_CHECKS) {
    const item = page.getByRole('listitem').filter({
      has: page.getByText(`${action} ${resource}`, { exact: true }),
    });
    const mark = isAllowed(user, action, resource) ? 'allowed' : 'denied';
    await expect(
      item.getByLabel(mark, { exact: true }),
      `${user}: ${action} ${resource}`,
    ).toBeVisible();
  }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
/** The open tab's panel. Closed panels stay in the DOM, so page-wide text matches them too. */
const panel = (page: Page, name: string) => page.getByRole('tabpanel', { name, exact: true });

/** Holds back requests to `url`: `requested` resolves at the first one, `release` lets them go. */
async function holdBack(page: Page, url: string) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await released;
    await route.continue();
  });
  return { requested: page.waitForRequest(url), release: () => release() };
}

/** Tells the page that its tab is in front again; the event bubbles up to the document. */
const returnToTab = (page: Page) => page.locator('html').dispatchEvent('visibilitychange');

test.describe('the sidebar', () => {
  test('a late rider response leaves customer controls intact', async ({ page }) => {
    await openAs(page, 'customer1', '/customer');
    let release = () => {};
    const pending = new Promise<void>((resolve) => (release = resolve));
    const rider = '**/api/abilities?user=rider1';
    await page.route(rider, async (route) => {
      await pending;
      await route.continue();
    });
    const late = abilitiesLoaded(page, 'rider1');
    try {
      const requested = page.waitForRequest(rider);
      await page.getByRole('combobox').click();
      await page.getByRole('option', { name: 'rider1', exact: true }).click();
      await requested;
      await expect(button(page, 'Order Now')).toHaveCount(0);
      const loaded = abilitiesLoaded(page, 'customer1');
      await page.getByRole('combobox').click();
      await page.getByRole('option', { name: 'customer1', exact: true }).click();
      await loaded;
      await expectSidebar(page, 'customer1');
    } finally {
      release();
    }
    await late;
    await expectSidebar(page, 'customer1');
    await expect(button(page, 'Order Now')).toBeVisible();
  });

  for (const user of USERS) {
    test(`lists what ${user} may and may not do, on every page`, async ({ page }) => {
      for (const name of ['Customer', 'Rider', 'Vendor', 'Admin']) {
        await openAs(page, user, `/${name.toLowerCase()}`);
        await expect(page.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
      }
    });
  }
});

// The README's walk through, in order: each step depends on the order the one before changed.
test.describe('an order from cart to delivery', () => {
  test.describe.configure({ mode: 'serial' });

  test('customer1 fills the cart and orders, and sees no staff controls', async ({ page }) => {
    await openAs(page, 'customer1', '/customer');
    const cart = panel(page, 'Cart');
    await expect(cart.getByText('Margherita pizza')).toBeVisible();
    await expect(cart.getByText('Garlic bread')).toBeVisible();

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

  test('switched to rider1, the Customer page has no cart and no menu', async ({ page }) => {
    await openAs(page, 'customer1', '/customer');
    await expect(button(page, 'Order Now')).toBeVisible();

    const loaded = abilitiesLoaded(page, 'rider1');
    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: 'rider1', exact: true }).click();
    await loaded;
    await expectSidebar(page, 'rider1');

    const cart = panel(page, 'Cart');
    await expect(cart.getByText('rider1 may not place orders.')).toBeVisible();
    await expect(button(page, 'Order Now')).toHaveCount(0);
    await expect(cart.getByText('Margherita pizza')).toHaveCount(0);
  });

  test('vendor1 fulfills the order and may not deliver or assign it', async ({ page }) => {
    await openAs(page, 'vendor1', '/vendor');
    await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
    await expect(button(page, 'Fulfill')).toBeVisible();
    await expect(button(page, 'Deliver')).toHaveCount(0);
    await expect(button(page, 'Assign')).toHaveCount(0);

    await button(page, 'Fulfill').click();
    await expect(page.getByText('Order Fulfilled')).toBeVisible();
    await expect(button(page, 'Fulfill')).toHaveCount(0);
  });

  test('vendor1 creates a meal and may delete meals', async ({ page }) => {
    await openAs(page, 'vendor1', '/vendor');
    await tab(page, 'Meals').click();
    await expect(page.getByRole('heading', { name: 'Create Meal' })).toBeVisible();
    await expect(button(page, 'Delete Garlic bread')).toBeVisible();

    await page.getByLabel('Name').fill('Tiramisu');
    await page.getByLabel('Price').fill('55');
    await button(page, 'Create').click();
    await expect(page.getByText('Meal Created')).toBeVisible();
    await expect(button(page, 'Delete Tiramisu')).toBeVisible();
  });

  test('returning to the tab keeps the meal vendor1 is typing', async ({ page }) => {
    await openAs(page, 'vendor1', '/vendor');
    await tab(page, 'Meals').click();
    await page.getByLabel('Name').fill('Half a name');

    const loaded = abilitiesLoaded(page, 'vendor1');
    const listed = page.waitForResponse('**/api/meals');
    await returnToTab(page);
    await loaded;
    await listed;
    await expect(page.getByLabel('Name')).toHaveValue('Half a name');
  });

  test('admin1 assigns rider1 to the fulfilled order', async ({ page }) => {
    await openAs(page, 'admin1', '/admin');
    await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
    await expect(button(page, 'Deliver')).toBeVisible();
    await expect(button(page, 'Fulfill')).toHaveCount(0);

    await button(page, 'Assign').click();
    await expect(page.getByText('Required')).toBeVisible();

    await page.getByLabel('Rider', { exact: true }).fill('rider1');
    await button(page, 'Assign').click();
    await expect(page.getByText('Assigned Rider')).toBeVisible();
    await expect(button(page, 'Assign')).toHaveCount(0);
  });

  test('rider1 delivers the order and may not fulfill or assign it', async ({ page }) => {
    await openAs(page, 'rider1', '/rider');
    await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
    await expect(button(page, 'Deliver')).toBeVisible();
    await expect(button(page, 'Fulfill')).toHaveCount(0);
    await expect(button(page, 'Assign')).toHaveCount(0);

    await button(page, 'Deliver').click();
    await expect(page.getByText('Order Delivered')).toBeVisible();
    await expect(button(page, 'Deliver')).toHaveCount(0);
  });
});

test.describe('the Vendor page Meals tab', () => {
  test('rider1 may not read meals: no menu and no form', async ({ page }) => {
    await openAs(page, 'rider1', '/vendor');
    await tab(page, 'Meals').click();
    const meals = panel(page, 'Meals');
    await expect(meals.getByText('rider1 may not read meals.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Create Meal' })).toHaveCount(0);
    await expect(meals.getByText('Margherita pizza')).toHaveCount(0);
  });

  test('switched from vendor1, rider1 never sees the menu, not even when it arrives late', async ({
    page,
  }) => {
    await openAs(page, 'vendor1', '/vendor');
    await tab(page, 'Meals').click();
    const meals = panel(page, 'Meals');
    await expect(meals.getByText('Margherita pizza')).toBeVisible();

    // Hold back the menu that vendor1's page asks for when it loads its lists again, and the answer
    // to what rider1 may do.
    const menu = await holdBack(page, '**/api/meals');
    const rider = await holdBack(page, '**/api/abilities?user=rider1');
    await returnToTab(page);
    await menu.requested;
    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: 'rider1', exact: true }).click();
    await rider.requested;
    await expect(meals.getByText('Margherita pizza')).toHaveCount(0);

    const loaded = abilitiesLoaded(page, 'rider1');
    rider.release();
    await loaded;
    await expectSidebar(page, 'rider1');
    const late = page.waitForResponse('**/api/meals');
    menu.release();
    await (await late).finished();
    await expect(meals.getByText('rider1 may not read meals.')).toBeVisible();
    await expect(meals.getByText('Margherita pizza')).toHaveCount(0);
  });

  test('customer1 sees the menu but cannot create or delete meals', async ({ page }) => {
    await openAs(page, 'customer1', '/vendor');
    await tab(page, 'Meals').click();
    await expect(panel(page, 'Meals').getByText('Margherita pizza')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Create Meal' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Delete / })).toHaveCount(0);
  });
});

test('a message fits on a phone', async ({ page }) => {
  await openAs(page, 'customer1', '/customer');
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, 'Order Now').click();
  const message = page.getByRole('alert').filter({ hasText: 'Add Meals to Cart First' });
  // The message itself grows into place; the box around it has its full width from the start.
  await expect(page.locator('.p-toast', { has: message })).toBeInViewport({ ratio: 1 });
});

// Hiding a control is not enforcement: the server must refuse the same actions on its own.
test.describe('the API, called directly', () => {
  const denied = [
    { user: 'rider1', method: 'POST', path: '/api/orders' },
    { user: 'customer1', method: 'POST', path: '/api/meals' },
    { user: 'vendor1', method: 'POST', path: '/api/order/1/deliver' },
    { user: 'rider1', method: 'GET', path: '/api/meals' },
  ] as const;

  for (const { user, method, path } of denied) {
    test(`answers 403 to ${user} on ${method} ${path}`, async ({ request }) => {
      const response = await request.fetch(path, { method, headers: { user }, data: {} });
      expect(response.status()).toBe(403);
    });
  }

  test('answers 200 to customer1 on GET /api/meals', async ({ request }) => {
    const response = await request.get('/api/meals', { headers: { user: 'customer1' } });
    expect(response.status()).toBe(200);
  });
});
