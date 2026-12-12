// Opens the dashboard as every demo user and checks that each sees the cards and buttons the policy
// allows and nothing else, against the mock PDP (playwright.config.ts). Any console error, uncaught
// exception, failed request or error response in the browser fails the test that caused it.
import { test as base, expect, type Page } from '@playwright/test';
import { users } from '#app/data/users';
import { CHECKS, permissionKey } from '#app/permissions';
import { isAllowed } from '#e2e/pdp-decisions';
import { SERVICE_URL } from '#e2e/urls';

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

/** Each card on the overview: the check that shows it, and its button with the check behind it. */
const CARDS = [
  { heading: 'Projects', read: 'projects', button: 'New Project', action: 'create' },
  { heading: 'Tasks', read: 'tasks', button: 'Add Task', action: 'create' },
  { heading: 'Teams', read: 'teams', button: 'Add Member', action: 'create' },
  { heading: 'Reports', read: 'reports', button: 'Generate Report', action: 'create' },
  { heading: 'Settings', read: 'settings', button: 'Manage Settings', action: 'update' },
] as const;

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openOverviewAs(page: Page, id: string): Promise<void> {
  await page.goto(`/overview?user=${encodeURIComponent(id)}`);
}

/** The dashboard shows a card and its button exactly when the PDP allows them for `id`. */
async function expectDashboardOf(page: Page, id: string, name: string): Promise<void> {
  await expect(heading(page, `What ${name} may do`)).toBeVisible();
  for (const card of CARDS) {
    const canRead = isAllowed(id, 'read', card.read);
    await expect(heading(page, card.heading), `${name}: ${card.heading}`).toHaveCount(
      canRead ? 1 : 0,
    );
    const canAct = canRead && isAllowed(id, card.action, card.read);
    await expect(button(page, card.button), `${name}: ${card.button}`).toHaveCount(canAct ? 1 : 0);
  }
  for (const check of CHECKS) {
    const key = permissionKey(check);
    const mark = isAllowed(id, check.action, check.resource) ? 'allowed' : 'denied';
    await expect(page.getByRole('img', { name: `${key} ${mark}`, exact: true })).toBeVisible();
  }
}

test.describe('the overview', () => {
  for (const { id, name } of users) {
    test(`shows ${name} what their role allows, and nothing else`, async ({ page }) => {
      await openOverviewAs(page, id);
      await expectDashboardOf(page, id, name);
    });
  }

  test('opens from the home page as the first user, Alex Smith', async ({ page }) => {
    await page.goto('/');
    await expect(heading(page, 'Welcome to TaskFlow!')).toBeVisible();
    await page.getByRole('link', { name: 'Dashboard' }).click();
    await expect(page).toHaveURL(/\/overview$/);
    await expectDashboardOf(page, 'alex.smith@taskflow.com', 'Alex Smith');
  });

  test('switches user from the header picker', async ({ page }) => {
    await openOverviewAs(page, 'alex.smith@taskflow.com');
    await expect(button(page, 'Manage Settings')).toBeVisible();

    await page.getByLabel('Signed in as').selectOption('taylor.wong@taskflow.com');
    await expect(page).toHaveURL(/user=taylor.wong%40taskflow.com/);
    await expectDashboardOf(page, 'taylor.wong@taskflow.com', 'Taylor Wong');
    await expect(page.getByText('Current Role: Viewer')).toBeVisible();
  });
});

// Without the browserProblems fixture: this test makes the request fail on purpose.
base('shows an error, and no cards, when the permission service fails', async ({ page }) => {
  await page.route('**/bulk', (route) => route.fulfill({ status: 502, json: { error: 'down' } }));
  await openOverviewAs(page, 'alex.smith@taskflow.com');
  await expect(page.getByRole('alert')).toHaveText(
    'Error: Could not fetch permissions: the permission service answered 502',
  );
  await expect(heading(page, 'Projects')).toHaveCount(0);
});

// The blog post's own test of the service: GET /?user=...&action=...&resource=...
test.describe('the permission service, called directly', () => {
  const ask = (query: string) => `${SERVICE_URL}/?${query}`;

  test('allows Jane Doe to update projects', async ({ request }) => {
    const response = await request.get(
      ask('user=jane.doe@taskflow.com&action=update&resource=projects'),
    );
    expect(await response.json()).toEqual({ permitted: true });
  });

  test('denies Jane Doe deleting projects', async ({ request }) => {
    const response = await request.get(
      ask('user=jane.doe@taskflow.com&action=delete&resource=projects'),
    );
    expect(await response.json()).toEqual({ permitted: false });
  });

  test('answers 400 to a check without a resource', async ({ request }) => {
    const response = await request.get(ask('user=jane.doe@taskflow.com&action=read'));
    expect(response.status()).toBe(400);
  });
});
