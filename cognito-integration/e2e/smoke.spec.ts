import { expect, type Page, test } from '@playwright/test';
import { PERSONAS, type PersonaName } from '#e2e/fixture';

/** What each persona should see, as the policy in src/policy.ts says. */
const EXPECTED: Record<PersonaName, { roles: string; say: boolean; wave: boolean }> = {
  admin: { roles: 'admin', say: true, wave: true },
  viewer: { roles: 'viewer', say: false, wave: true },
  newcomer: { roles: 'viewer', say: false, wave: true },
};

/**
 * Collects console errors and failed requests. A 403 from an action the persona may not take is
 * expected (the page calls the API either way); so is the browser's console line about it.
 */
function watchProblems(page: Page, expected403: readonly string[]) {
  const problems: string[] = [];
  const isExpected403 = (url: string, status: number) =>
    status === 403 && expected403.some((path) => new URL(url).pathname === path);
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const where = msg.location().url;
    if (where !== '' && msg.text().includes('status of 403') && isExpected403(where, 403)) return;
    problems.push(`console: ${msg.text()} (${where})`);
  });
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('requestfailed', (req) =>
    problems.push(`request failed: ${req.url()} ${req.failure()?.errorText ?? ''}`),
  );
  page.on('response', (res) => {
    if (res.status() >= 400 && !isExpected403(res.url(), res.status()))
      problems.push(`HTTP ${res.status()}: ${res.request().method()} ${res.url()}`);
  });
  return problems;
}

test('signed out: the page offers sign-in and shows nothing of a user', async ({ page }) => {
  const problems = watchProblems(page, []);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cognito and Permit.io');
  await expect(page.getByRole('button', { name: 'Sign in with Cognito' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What Permit allows you' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Say hello' })).toBeHidden();
  await expect(page.locator('#status')).toBeEmpty();
  expect(problems).toEqual([]);
});

for (const [name, expected] of Object.entries(EXPECTED) as [PersonaName, typeof EXPECTED.admin][]) {
  const persona = PERSONAS[name];

  test(`${name}: signs in, sees its permissions, and the API answers as the policy says`, async ({
    page,
  }) => {
    const denied = (['say', 'wave'] as const).filter((a) => !expected[a]);
    const problems = watchProblems(
      page,
      denied.map((a) => `/api/hello/${a}`),
    );

    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in with Cognito' }).click();
    await page.getByRole('link', { name: `Sign in as ${persona.email}` }).click();

    await expect(page.getByRole('heading', { name: 'What Permit allows you' })).toBeVisible();
    await expect(page.locator('#email')).toHaveText(persona.email);
    await expect(page.locator('#user-key')).toHaveText(persona.sub);
    await expect(page.locator('#roles')).toHaveText(expected.roles);
    const badges = page.locator('#allowed > li');
    const badgeText = (['say', 'wave'] as const).map(
      (a) => `${a}: ${expected[a] ? 'allowed' : 'denied'}`,
    );
    await expect(badges).toHaveText(badgeText);
    await expect(page.getByRole('button', { name: 'Sign in with Cognito' })).toBeHidden();

    const log = page.getByRole('list', { name: 'Responses' }).locator('li');
    for (const action of ['say', 'wave'] as const) {
      await page
        .getByRole('button', { name: `${action === 'say' ? 'Say' : 'Wave'} hello` })
        .click();
      await expect(log.first()).toHaveText(
        expected[action]
          ? `POST /api/hello/${action}: 200 Permitted to ${action} hello`
          : `POST /api/hello/${action}: 403 Not permitted to ${action} hello`,
      );
      await expect(log.first()).toHaveAttribute('data-allowed', String(expected[action]));
    }
    await expect(log).toHaveCount(2);

    await page.getByRole('button', { name: 'Refresh permissions' }).click();
    await expect(badges).toHaveText(badgeText);
    await expect(page.locator('#status')).toBeEmpty();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in with Cognito' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What Permit allows you' })).toBeHidden();

    expect(problems).toEqual([]);
  });
}
