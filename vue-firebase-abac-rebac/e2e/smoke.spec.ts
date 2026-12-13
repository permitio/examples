// Signs in through the Firebase Auth Emulator as the demo users and walks an order through the app
// against the mock Permit (playwright.config.ts): free delivery (ABAC), a vendor fulfilling only
// their own order (ReBAC) and riders' eligibility (ABAC), each allowed once and denied once. Any
// console error, uncaught exception, failed request or error response other than the 403s a test
// expects fails the test.
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { DEMO_USERS } from '#shared/demo';

const test = base.extend<{ browserProblems: string[] }>({
  browserProblems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        // Chromium logs each 403 as a failed resource load; the tests check those denies.
        const isDeny = message.text().includes('status of 403');
        if (message.type() === 'error' && !isDeny) problems.push(`console: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`));
      page.on('requestfailed', (request) =>
        problems.push(
          `failed: ${request.method()} ${request.url()} ${request.failure()?.errorText}`,
        ),
      );
      page.on('response', (response) => {
        if (response.status() >= 400 && response.status() !== 403) {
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

type DemoUid = (typeof DEMO_USERS)[number]['uid'];
const nameOf = (uid: DemoUid) => DEMO_USERS.find((user) => user.uid === uid)?.name ?? uid;

async function signIn(page: Page, uid: DemoUid): Promise<void> {
  await page.goto('/sign-in');
  await page.getByRole('button', { name: `Sign in as ${nameOf(uid)}` }).click();
  const role = DEMO_USERS.find((user) => user.uid === uid)?.role;
  await expect(page).toHaveURL(new RegExp(`/${role}$`));
  await expect(page.getByLabel('Signed-in user')).toContainText(nameOf(uid));
}

const toast = (page: Page, summary: string) =>
  page.locator('.p-toast-message').filter({ hasText: summary });

const orderPanel = (page: Page, vendorName: string): Locator =>
  page.locator('[data-pc-name="accordionpanel"]').filter({ hasText: vendorName });

/** Clicks `button` and waits for the API's answer, returning its status. */
async function clickAndAnswer(page: Page, button: Locator): Promise<number> {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/order') && r.request().method() === 'POST'),
    button.click(),
  ]);
  return response.status();
}

test('the sign-in page lists the demo users of the Auth Emulator', async ({ page }) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  for (const user of DEMO_USERS) {
    await expect(page.getByRole('button', { name: `Sign in as ${user.name}` })).toBeVisible();
  }
});

test('a customer pays delivery under 500 and gets it free from 500 (ABAC)', async ({ page }) => {
  await signIn(page, 'customer1');
  await expect(page.getByLabel('Signed-in user')).toContainText('customer');

  await page.getByRole('button', { name: 'Add Margherita pizza' }).click();
  await page.getByRole('button', { name: 'Order Now' }).click();
  await expect(toast(page, 'Order Placed')).toContainText('170 💵');
  const paid = orderPanel(page, 'Pizza Palace');
  await expect(paid).toContainText('Delivery Fee50 💵');

  await page.getByRole('tab', { name: 'Cart' }).click();
  await page.getByRole('button', { name: 'Add Salmon roll' }).click();
  await page.getByRole('button', { name: 'Add Sushi platter' }).click();
  await page.getByRole('button', { name: 'Order Now' }).click();
  await expect(toast(page, 'Order Placed with Free Delivery')).toContainText('540 💵');
  await expect(orderPanel(page, 'Sushi Spot')).toContainText('Delivery FeeFREE');
});

test('a customer may not fulfill an order', async ({ page }) => {
  await signIn(page, 'customer1');
  await page.getByRole('link', { name: 'Vendor' }).click();
  const fulfill = orderPanel(page, 'Pizza Palace').getByRole('button', { name: 'Fulfill' });
  expect(await clickAndAnswer(page, fulfill)).toBe(403);
  await expect(toast(page, 'Not permitted')).toBeVisible();
});

test('a vendor fulfills their own order, and not another vendor’s (ReBAC)', async ({ page }) => {
  await signIn(page, 'vendor1');
  await page.getByRole('link', { name: 'Vendor' }).click();

  const other = orderPanel(page, 'Sushi Spot').getByRole('button', { name: 'Fulfill' });
  expect(await clickAndAnswer(page, other)).toBe(403);
  await expect(toast(page, 'Not permitted')).toContainText('Only the vendor of order');

  const own = orderPanel(page, 'Pizza Palace').getByRole('button', { name: 'Fulfill' });
  expect(await clickAndAnswer(page, own)).toBe(200);
  await expect(toast(page, 'Order Fulfilled')).toBeVisible();
  await expect(
    orderPanel(page, 'Pizza Palace').getByRole('button', { name: 'Fulfill' }),
  ).toHaveCount(0);
});

test('a new rider delivers orders under 500 only; a rider with 500 rides any (ABAC)', async ({
  page,
}) => {
  await signIn(page, 'rider2');
  await page.getByRole('link', { name: 'Rider' }).click();

  const free = orderPanel(page, 'Sushi Spot').getByRole('button', { name: 'Deliver' });
  expect(await clickAndAnswer(page, free)).toBe(403);
  await expect(toast(page, 'Not permitted')).toContainText('with 40 rides');

  const paid = orderPanel(page, 'Pizza Palace').getByRole('button', { name: 'Deliver' });
  expect(await clickAndAnswer(page, paid)).toBe(200);
  await expect(page.getByLabel('Signed-in user')).toContainText('41 rides');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await signIn(page, 'rider1');
  await page.getByRole('link', { name: 'Rider' }).click();
  const eligible = orderPanel(page, 'Sushi Spot').getByRole('button', { name: 'Deliver' });
  expect(await clickAndAnswer(page, eligible)).toBe(200);
  await expect(orderPanel(page, 'Sushi Spot')).toContainText('Rita Rider');
});
