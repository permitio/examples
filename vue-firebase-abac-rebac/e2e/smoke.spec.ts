// Signs in through the Firebase Auth emulator as each demo user and walks two orders from the cart
// to delivery: one under 500 that pays for delivery, and one of 500 or more that gets it free.
// Along the way it checks Permit's denials: another vendor's fulfill (ReBAC) and a new rider's
// free-delivery order (ABAC), against the fake Permit (playwright.config.ts). Any console error,
// uncaught exception, failed request or error response in the app fails the test that caused it,
// except the 403s a deny test expects.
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
      page.on('requestfailed', (request) => {
        const errorText = request.failure()?.errorText;
        // A navigation, such as signing out, cancels the page's pending fetches.
        if (errorText === 'net::ERR_ABORTED') return;
        problems.push(`failed: ${request.method()} ${request.url()} ${errorText}`);
      });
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
/** One order's panel in the orders list. */
const orderPanel = (page: Page, id: number) =>
  page.locator('.p-accordionpanel').filter({ hasText: `Order #${id}` });

/** Signs in through the emulator's Google popup as the demo user `uid`. */
async function signIn(page: Page, uid: string): Promise<void> {
  await page.goto('/sign-in');
  const opened = page.waitForEvent('popup');
  await button(page, 'Sign in with Google').click();
  const popup = await opened;
  // The emulator's page binds its click handlers on load; a click before that is lost.
  await popup.waitForLoadState('load');
  await popup.getByText(`${uid}@example.com`).click();
  await expect(page).toHaveURL(/\/customer$/);
  await expect(page.getByTestId('uid')).toHaveText(uid);
}

/** Opens `path` and waits until the page has loaded the orders. */
async function open(page: Page, path: string): Promise<void> {
  const loaded = page.waitForResponse((r) => r.url().endsWith('/api/orders') && r.ok());
  await page.goto(path);
  await loaded;
}

async function placeOrder(page: Page, meals: string[], delivery: string): Promise<void> {
  for (const meal of meals) await button(page, `Add ${meal}`).click();
  await button(page, 'Order Now').click();
  await expect(page.getByText(`${delivery}. Check the Orders tab.`)).toBeVisible();
}

test('sends a signed-out visitor to the sign-in page, and signs out', async ({ page }) => {
  await page.goto('/vendor');
  await expect(page).toHaveURL(/\/sign-in$/);

  await signIn(page, 'customer1');
  await expect(page.getByText('Ada Customer')).toBeVisible();
  await button(page, 'Sign out').click();

  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/customer');
  await expect(page).toHaveURL(/\/sign-in$/);
});

// The README's walk through, in order: each step depends on the orders the one before changed.
test.describe('two orders from cart to delivery', () => {
  test.describe.configure({ mode: 'serial' });

  test('customer1 pays for delivery under 500, and gets it free from 500 (ABAC)', async ({
    page,
  }) => {
    await signIn(page, 'customer1');
    await open(page, '/customer');

    await placeOrder(
      page,
      ['Margherita pizza', 'Margherita pizza', 'Garlic bread'],
      'Delivery fee: 50 💵',
    );
    await placeOrder(page, ['Party pizza box'], 'Free delivery');

    await tab(page, 'Orders').click();
    await expect(orderPanel(page, 1)).toContainText('330 💵');
    await expect(orderPanel(page, 2)).toContainText('Free');
    await expect(button(page, 'Fulfill')).toHaveCount(0);
    await expect(button(page, 'Deliver')).toHaveCount(0);
  });

  test.describe('denials', () => {
    test.use({ expectDenials: true });

    test("vendor2 may not fulfill vendor1's order (ReBAC)", async ({ page }) => {
      await signIn(page, 'vendor2');
      await open(page, '/vendor');

      await orderPanel(page, 2).getByRole('button', { name: 'Fulfill' }).click();

      await expect(
        page.getByText("Only the vendor of order 2's meals may fulfill it."),
      ).toBeVisible();
      await expect(orderPanel(page, 2).getByRole('button', { name: 'Fulfill' })).toBeVisible();
    });
  });

  test('vendor1 fulfills both orders', async ({ page }) => {
    await signIn(page, 'vendor1');
    await open(page, '/vendor');

    for (const id of [1, 2]) {
      await orderPanel(page, id).getByRole('button', { name: 'Fulfill' }).click();
      await expect(orderPanel(page, id).getByRole('button', { name: 'Fulfill' })).toHaveCount(0);
    }
  });

  test('admin1 assigns rider1 to the order under 500', async ({ page }) => {
    await signIn(page, 'admin1');
    await open(page, '/admin');

    await orderPanel(page, 1).getByLabel('Rider', { exact: true }).fill('rider1');
    await orderPanel(page, 1).getByRole('button', { name: 'Assign' }).click();

    await expect(page.getByText('Assigned Rider')).toBeVisible();
    await expect(orderPanel(page, 1)).toContainText('rider1');
  });

  test.describe('a new rider', () => {
    test.use({ expectDenials: true });

    test('rider1 delivers the order under 500, and may not deliver the free one', async ({
      page,
    }) => {
      await signIn(page, 'rider1');
      await open(page, '/rider');

      await orderPanel(page, 1).getByRole('button', { name: 'Deliver' }).click();
      await expect(orderPanel(page, 1).getByRole('button', { name: 'Deliver' })).toHaveCount(0);

      await orderPanel(page, 2).getByRole('button', { name: 'Deliver' }).click();
      await expect(
        page.getByText(
          'Only riders with 500 or more rides may deliver a free-delivery order. You have 121.',
        ),
      ).toBeVisible();
    });
  });

  test('rider2, with 650 rides, delivers the free-delivery order', async ({ page }) => {
    await signIn(page, 'rider2');
    await open(page, '/rider');

    await orderPanel(page, 2).getByRole('button', { name: 'Deliver' }).click();

    await expect(page.getByText('Order Delivered')).toBeVisible();
    await expect(button(page, 'Deliver')).toHaveCount(0);
  });
});

test.describe('the API, called directly', () => {
  test('answers 401 without a sign-in, and to a forged token', async ({ request }) => {
    const unsigned = await request.get('/api/orders');
    const forged = await request.get('/api/orders', {
      headers: { authorization: 'Bearer not-a-firebase-token' },
    });

    expect(unsigned.status()).toBe(401);
    expect(forged.status()).toBe(401);
  });
});
