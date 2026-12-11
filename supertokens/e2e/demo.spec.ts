import { randomUUID } from 'node:crypto';
import { test as base, expect, type Page } from '@playwright/test';
import { DENIED_NOTICE } from '#lib/card';
import { DEMO_GPG_KEY, TENANT } from '#lib/policy';

/**
 * Signs up one user per persona through SuperTokens' own form and checks what the pages show it.
 * Any console error or failed request fails the test, except the error answers the persona
 * expects.
 */

/** e2e/mock-permit.ts, where the test can unassign a role. Unset against a real PDP. */
const STAND_IN_URL = process.env['E2E_PERMIT_STAND_IN_URL'];

/** Without a session, SuperTokens' frontend asks for a refresh before it sends you to sign in. */
const NO_SESSION_REFRESH = { status: 401, path: '/api/auth/session/refresh' };

type ErrorAnswer = { status: number; path: string };

const test = base.extend<{ expectedErrors: ErrorAnswer[]; pageProblems: string[] }>({
  expectedErrors: [[], { option: true }],
  pageProblems: [
    async ({ page, expectedErrors }, use) => {
      const problems: string[] = [];
      const expected = [NO_SESSION_REFRESH, ...expectedErrors];
      const isExpected = (url: string, matches: (status: number) => boolean) =>
        expected.some(({ status, path }) => new URL(url).pathname === path && matches(status));
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() !== 'error') return;
        const { url } = message.location();
        if (url !== '' && isExpected(url, (status) => message.text().includes(` ${status} `))) {
          return;
        }
        problems.push(`console error: ${message.text()} (${url})`);
      });
      page.on('response', (response) => {
        if (response.status() < 400) return;
        if (isExpected(response.url(), (status) => status === response.status())) return;
        problems.push(`HTTP ${response.status()} ${response.request().method()} ${response.url()}`);
      });
      page.on('requestfailed', (request) => {
        // The redirect to /auth can cancel the refresh request it follows from.
        const aborted = request.failure()?.errorText === 'net::ERR_ABORTED';
        if (aborted && isExpected(request.url(), () => true)) return;
        problems.push(
          `failed ${request.method()} ${request.url()}: ${request.failure()?.errorText}`,
        );
      });
      await use(problems);
      expect(problems, 'console errors and failed requests').toEqual([]);
    },
    { auto: true },
  ],
});

const learnMore = (page: Page) => page.getByRole('button', { name: 'Learn more' });
const copyKey = (page: Page) => page.getByRole('button', { name: 'Copy GPG Key' });
const hobbies = (page: Page) => page.getByRole('heading', { name: 'Hobbies' });
// Scoped to <main>: Next.js' route announcer is a role="alert" element too.
const notice = (page: Page) => page.getByRole('main').getByRole('alert');

/** Signs up a new user from the home page and returns its SuperTokens user ID. */
async function signUp(page: Page, domain: string): Promise<string> {
  await page.goto('/');
  await page.getByRole('link', { name: 'Start Demo' }).click();
  await expect(page).toHaveURL(/\/auth/);
  await page.getByText('Sign Up', { exact: true }).click();
  await expect(page).toHaveURL(/show=signup/);

  // The form can re-render while it loads and drop what was typed, so fill it until it holds.
  const email = page.locator('input[name="email"]');
  const password = page.locator('input[name="password"]');
  const address = `e2e-${randomUUID()}@${domain}`;
  const secret = `e2e-${randomUUID()}-A1`;
  await expect(async () => {
    await email.fill(address);
    await password.fill(secret);
    await expect(email).toHaveValue(address, { timeout: 500 });
    await expect(password).toHaveValue(secret, { timeout: 500 });
  }).toPass();
  await page.getByRole('button', { name: 'SIGN UP' }).click();

  await expect(page).toHaveURL(/\/demo$/);
  const userId = page.locator('.signed-in code');
  await expect(userId).not.toBeEmpty();
  await expect(learnMore(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  return (await userId.textContent()) ?? '';
}

test.describe('signed out', () => {
  test('the home page explains the roles and starts the demo', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('SuperTokens x Permit');
    await expect(page.getByText('Permit decides what the demo page shows')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start Demo' })).toHaveAttribute('href', '/auth');
  });

  test('the demo page sends a visitor to sign in', async ({ page }) => {
    await page.goto('/demo');
    await expect(page).toHaveURL(/\/auth/);
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(learnMore(page)).toHaveCount(0);
  });
});

test.describe('Friend', () => {
  test('sees the card and copies the GPG key', async ({ page }) => {
    await signUp(page, 'permit.io');

    await learnMore(page).click();
    await expect(hobbies(page)).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(5);
    await copyKey(page).click();
    await expect(page.getByText(DEMO_GPG_KEY)).toBeVisible();

    await page.getByRole('button', { name: 'Back to Profile' }).click();
    await expect(learnMore(page)).toBeVisible();
    await page.getByRole('button', { name: 'Logout' }).click();
    await expect(page).toHaveURL(/\/auth/);
  });
});

test.describe('Stranger', () => {
  test.use({ expectedErrors: [{ status: 403, path: '/api/auth/permit' }] });

  test('sees the card without the GPG key, and the key route refuses', async ({ page }) => {
    await signUp(page, 'example.com');

    await learnMore(page).click();
    await expect(hobbies(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to Profile' })).toBeVisible();
    await expect(copyKey(page)).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);

    const keyAnswer = await page.request.get('/api/auth/gpg-key');
    expect(keyAnswer.status()).toBe(403);
    expect(await keyAnswer.text()).not.toContain(DEMO_GPG_KEY);
  });

  test('without a role, sees the 403 notice and a closed card', async ({ page, request }) => {
    test.skip(STAND_IN_URL === undefined, 'Needs the Permit stand-in (E2E_PERMIT_STAND_IN_URL)');
    const userId = await signUp(page, 'example.com');
    const unassign = await request.delete(`${STAND_IN_URL}/v2/facts/e2e/e2e/role_assignments`, {
      data: { user: userId, role: 'Stranger', tenant: TENANT },
    });
    expect(unassign.ok()).toBe(true);

    await learnMore(page).click();
    await expect(notice(page)).toContainText(DENIED_NOTICE);
    await expect(learnMore(page)).toBeVisible();
    await expect(hobbies(page)).toHaveCount(0);
  });
});
