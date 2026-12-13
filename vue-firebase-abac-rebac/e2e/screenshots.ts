// Takes the README's screenshots of the running app (docker compose up) at 1440x900, 2x: sign-in
// through the Auth Emulator, an order with free delivery, a ReBAC deny and allow, and an ABAC deny.
// It places new orders each run. Run: pnpm screenshots (APP_URL, default http://localhost:3000).
import { mkdirSync } from 'node:fs';
import { chromium, type Locator, type Page } from '@playwright/test';
import { DEMO_USERS } from '#shared/demo';

const APP_URL = process.env['APP_URL'] || `http://localhost:${process.env['APP_PORT'] || 3000}`;
const OUT = 'screenshots';

const browser = await chromium.launch();
// A context of its own for each user: Firebase keeps the signed-in user in the context's storage.
const newPage = async () => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: 'light',
  });
  return context.newPage();
};

const nameOf = (uid: string) => DEMO_USERS.find((user) => user.uid === uid)?.name ?? uid;
const toast = (page: Page, summary: string) =>
  page.locator('.p-toast-message').filter({ hasText: summary }).last();
const newestOrder = (page: Page, vendorName: string): Locator =>
  page.locator('[data-pc-name="accordionpanel"]').filter({ hasText: vendorName }).first();

async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  // Lets the toasts and the tab indicator finish their transitions.
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`${OUT}/${name}.png`);
}

async function signIn(uid: string): Promise<Page> {
  const page = await newPage();
  await page.goto(`${APP_URL}/sign-in`);
  await page.getByRole('button', { name: `Sign in as ${nameOf(uid)}` }).click();
  await page.getByLabel('Signed-in user').getByText(nameOf(uid)).first().waitFor();
  return page;
}

async function dismissToasts(page: Page): Promise<void> {
  for (const close of await page.locator('.p-toast-close-button').all()) await close.click();
}

/**
 * Clicks `button` until the API answers `status`: the PDP learns of a new order's Order#vendor
 * assignment a few seconds after the backend writes it.
 */
async function clickUntil(page: Page, button: Locator, status: number): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/order') && r.request().method() === 'POST',
      ),
      button.click(),
    ]);
    if (response.status() === status) return;
    await dismissToasts(page);
    await page.waitForTimeout(2000);
  }
  throw new Error(`The API never answered ${status}.`);
}

mkdirSync(OUT, { recursive: true });

const signInPage = await newPage();
await signInPage.goto(`${APP_URL}/sign-in`);
await signInPage.getByRole('button', { name: 'Sign in as Ada Admin' }).waitFor();
await shoot(signInPage, 'sign-in');
await signInPage.close();

// A customer: an order under 500 pays delivery; from 500 it is free (ABAC).
const customer = await signIn('customer1');
await customer.getByRole('button', { name: 'Add Margherita pizza' }).click();
await customer.getByRole('button', { name: 'Order Now' }).click();
await toast(customer, 'Order Placed').waitFor();
await dismissToasts(customer);
await customer.getByRole('tab', { name: 'Cart' }).click();
await customer.getByRole('button', { name: 'Add Salmon roll' }).click();
await customer.getByRole('button', { name: 'Add Sushi platter' }).click();
await customer.getByRole('button', { name: 'Add Salmon roll' }).click();
await shoot(customer, 'cart');
await customer.getByRole('button', { name: 'Order Now' }).click();
await toast(customer, 'Order Placed with Free Delivery').waitFor();
await shoot(customer, 'free-delivery');
await customer.close();

// A vendor: denied on another vendor's order, allowed on their own (ReBAC).
const vendor = await signIn('vendor1');
await vendor.getByRole('link', { name: 'Vendor' }).click();
const sushi = newestOrder(vendor, 'Sushi Spot').getByRole('button', { name: 'Fulfill' });
await clickUntil(vendor, sushi, 403);
await toast(vendor, 'Not permitted').waitFor();
await shoot(vendor, 'vendor-denied');
await dismissToasts(vendor);
const pizza = newestOrder(vendor, 'Pizza Palace').getByRole('button', { name: 'Fulfill' });
await clickUntil(vendor, pizza, 200);
await toast(vendor, 'Order Fulfilled').waitFor();
await shoot(vendor, 'vendor-fulfilled');
await vendor.close();

// A rider with 40 rides: denied an order with free delivery (ABAC).
const rider = await signIn('rider2');
const free = newestOrder(rider, 'Sushi Spot').getByRole('button', { name: 'Deliver' });
await clickUntil(rider, free, 403);
await toast(rider, 'Not permitted').waitFor();
await shoot(rider, 'rider-denied');

await browser.close();
