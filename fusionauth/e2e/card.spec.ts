import { expect, type Page, test as base } from '@playwright/test';

/**
 * Signs in each persona through FusionAuth's own login page and checks what the card shows. The
 * PDP's answers come from `e2e/pdp-decisions.json` in CI, or from a real Permit environment.
 */

const PASSWORD = process.env['DEMO_USER_PASSWORD'] ?? 'fusionauth-demo';
const FRIEND = 'demo.friend@permit.io';
const STRANGER = 'demo.stranger@example.com';

/** Fails the test on any console error, failed request or error status the browser sees. */
const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('requestfailed', (request) =>
        problems.push(`failed: ${request.url()} ${request.failure()?.errorText ?? ''}`),
      );
      page.on('response', (response) => {
        if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
      });
      await use(problems);
      expect(problems, 'console errors and failed requests').toEqual([]);
    },
    { auto: true },
  ],
});

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in with FusionAuth' }).click();
  await page.locator('#loginId').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#password').press('Enter');
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
}

async function snapshot(page: Page, name: string): Promise<void> {
  await test.info().attach(name, {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
}

function decision(page: Page, action: string) {
  return page
    .getByRole('region', { name: 'Permit decisions' })
    .getByRole('listitem')
    .filter({ has: page.getByText(action, { exact: true }) });
}

test('signed out: the intro and the two demo accounts, no card', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Who may read the card?');
  await expect(page.getByText('Not signed in')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with FusionAuth' })).toBeVisible();
  await expect(page.getByText(FRIEND)).toBeVisible();
  await expect(page.getByText(STRANGER)).toBeVisible();
  await expect(page.getByRole('article', { name: 'Profile card' })).toHaveCount(0);
  await snapshot(page, 'signed-out');
});

test('friend: the card opens with the Copy GPG key button', async ({ page }) => {
  await signIn(page, FRIEND);
  const card = page.getByRole('article', { name: 'Profile card' });
  await expect(card.getByRole('heading', { name: 'Rowan Vale' })).toBeVisible();
  await card.getByRole('button', { name: 'Learn more' }).click();

  await expect(card.getByText('United Kingdom')).toBeVisible();
  await expect(decision(page, 'view-personal-info')).toContainText('Granted');
  await expect(decision(page, 'view-gpg-key')).toContainText('Granted');
  const copy = card.getByRole('button', { name: 'Copy GPG key' });
  await expect(copy).toBeVisible();
  await expect(card.getByText('Your role may not view the GPG key.')).toHaveCount(0);

  await copy.click();
  await expect(card.getByText(/^DEMO-ONLY /)).toBeVisible();
  await snapshot(page, 'friend-card');

  await page.getByRole('link', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in with FusionAuth' })).toBeVisible();
});

test('stranger: the card opens without the GPG key, and the key route answers 403', async ({
  page,
}) => {
  await signIn(page, STRANGER);
  const card = page.getByRole('article', { name: 'Profile card' });
  await card.getByRole('button', { name: 'Learn more' }).click();

  await expect(card.getByText('United Kingdom')).toBeVisible();
  await expect(decision(page, 'view-personal-info')).toContainText('Granted');
  await expect(decision(page, 'view-gpg-key')).toContainText('Denied');
  await expect(card.getByText('Your role may not view the GPG key.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Copy GPG key' })).toHaveCount(0);
  await snapshot(page, 'stranger-card');

  // The expected 403: outside the page, so the problems fixture doesn't count it.
  const key = await page.request.get('/gpg-key');
  expect(key.status()).toBe(403);
  expect(await key.text()).not.toContain('DEMO-ONLY');
});
