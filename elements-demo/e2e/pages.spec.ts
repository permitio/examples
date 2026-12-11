import { expect, test as base, type Page } from '@playwright/test';
import { STUB_EMBED_URL, STUB_ENV_ID } from '@e2e/stub-settings';
import { elementUrl } from '@/lib/elements';
import { PAGE_KEYS, PAGES } from '@/lib/pages';
import { DOCUMENT_ACTIONS, PERSONAS, ROLE_PERMISSIONS, TENANT, type Persona } from '@/lib/personas';

/**
 * Fails a test on any browser console error, uncaught page error, failed request or HTTP error
 * answer, in the page or its iframes. Screenshots of the failed page go to the test's output.
 */
const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('requestfailed', (request) => {
        problems.push(`request failed: ${request.url()} (${request.failure()?.errorText})`);
      });
      page.on('response', (response) => {
        if (response.status() >= 400) {
          problems.push(
            `HTTP ${response.status()}: ${response.request().method()} ${response.url()}`,
          );
        }
      });
      await use(problems);
      expect(problems, 'browser console errors and failed requests').toEqual([]);
    },
    { auto: true },
  ],
});

function personaLink(page: Page, persona: Persona) {
  return page.getByRole('link', { name: new RegExp(`^${persona.firstName} ${persona.lastName}`) });
}

test('the home page links each element page and lists the demo users', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Permit Elements demo' })).toBeVisible();
  for (const key of PAGE_KEYS) {
    await expect(
      page.getByRole('link', { name: new RegExp(`^${PAGES[key].title}`) }),
    ).toHaveAttribute('href', PAGES[key].href);
  }
  for (const persona of PERSONAS) {
    await expect(page.getByText(`${persona.email}, ${persona.role}`)).toBeVisible();
  }
});

for (const persona of PERSONAS) {
  for (const key of PAGE_KEYS) {
    const { href, title, element } = PAGES[key];

    test(`${title} as ${persona.firstName} (${persona.role})`, async ({ page }) => {
      await page.goto(`${href}?user=${encodeURIComponent(persona.key)}`);

      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page.getByRole('navigation').getByRole('link', { name: title })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(personaLink(page, persona)).toHaveAttribute('aria-current', 'true');

      // The frontendOnly login, with the JWT the app signed for this user.
      await expect(page.getByText('Logged in to Permit Elements.')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Log in again' })).toBeHidden();
      await expect(page.getByText(`"sub": "${persona.key}"`)).toBeVisible();

      // The element's iframe, with the query the docs' Generate Code dialog gives it.
      const iframe = page.locator(`iframe[title="${title}"]`);
      await expect(iframe).toHaveAttribute(
        'src',
        elementUrl({
          embedUrl: STUB_EMBED_URL,
          element,
          envId: STUB_ENV_ID,
          tenant: TENANT.key,
          darkMode: false,
        }),
      );
      await expect(
        page.frameLocator(`iframe[title="${title}"]`).getByRole('heading', { name: element }),
      ).toBeVisible();

      // The PDP's answers, as the policy gives them to the user's role.
      await page.getByRole('button', { name: 'Check document permissions' }).click();
      for (const action of DOCUMENT_ACTIONS) {
        const allowed = ROLE_PERMISSIONS[persona.role].includes(action);
        await expect(page.getByRole('listitem').filter({ hasText: `${action}:` })).toHaveText(
          `${action}: ${allowed ? 'allowed' : 'denied'}`,
        );
      }
    });
  }
}

test('logging out removes the element until the user logs in again', async ({ page }) => {
  const title = PAGES.userManagement.title;
  await page.goto(PAGES.userManagement.href);
  const iframe = page.locator(`iframe[title="${title}"]`);
  await expect(iframe).toBeVisible();

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(
    page.getByText('Logged out: permit.elements.logout() ends the session.'),
  ).toBeVisible();
  await expect(iframe).toBeHidden();
  await expect(page.getByText('The element loads once the user is logged in.')).toBeVisible();

  await page.getByRole('button', { name: 'Log in again' }).click();
  await expect(page.getByText('Logged in to Permit Elements.')).toBeVisible();
  await expect(iframe).toBeVisible();
});

test('dark mode reaches the element through its darkMode query', async ({ page }) => {
  const title = PAGES.auditLogs.title;
  await page.goto(PAGES.auditLogs.href);
  const iframe = page.locator(`iframe[title="${title}"]`);
  await expect(iframe).toHaveAttribute('src', /darkMode=false/);

  await page.getByRole('button', { name: 'Toggle dark mode' }).click();
  await expect(iframe).toHaveAttribute('src', /darkMode=true/);
});
