import permit from '@permitio/permit-js';
import { expect } from '@playwright/test';
import { test } from '@e2e/browser-test';
import { elementIframe, expectElementOf, hrefOf, LOGGED_IN } from '@e2e/page-helpers';
import { STUB_EMBED_URL, STUB_ENV_ID, STUB_URL } from '@e2e/stub-settings';
import { LOGIN_METHOD_KEYS, LOGIN_METHODS } from '@/lib/login-methods';
import { PAGE_KEYS, PAGES } from '@/lib/pages';
import { DOCUMENT_ACTIONS, PERSONAS, ROLE_PERMISSIONS } from '@/lib/personas';

test('the home page links each element page and login method, and lists the demo users', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Permit Elements demo' })).toBeVisible();
  for (const key of PAGE_KEYS) {
    await expect(
      page.getByRole('link', { name: new RegExp(`^${PAGES[key].title}`) }),
    ).toHaveAttribute('href', PAGES[key].href);
  }
  for (const { key } of PERSONAS) await expect(page.getByText(`(${key})`)).toBeVisible();
  for (const method of LOGIN_METHOD_KEYS) {
    await expect(page.getByRole('link', { name: LOGIN_METHODS[method].title })).toBeVisible();
  }
  await page.getByRole('link', { name: LOGIN_METHODS.header.title }).click();
  await expect(page).toHaveURL(hrefOf({ method: 'header' }));
  await expectElementOf(page, 'alice@example.com');
});

const members = PERSONAS.filter(({ isInvited, hasExpiredJwt }) => !isInvited && !hasExpiredJwt);
for (const { key: user, firstName, lastName, roles } of members) {
  for (const key of PAGE_KEYS) {
    const { title, element } = PAGES[key];
    const role = roles.default ?? 'viewer';

    test(`${title} as ${firstName} (${role})`, async ({ page }) => {
      await page.goto(hrefOf({ user }, key));
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page.getByRole('navigation').getByRole('link', { name: title })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(
        page.getByRole('link', { name: `${firstName} ${lastName} (${role})` }),
      ).toHaveAttribute('aria-current', 'true');
      await expect(page.getByText(LOGGED_IN)).toBeVisible();
      await expect(page.getByText(`"sub": "${user}"`)).toBeVisible();
      await expectElementOf(page, user, { key });
      await expect(elementIframe(page, key)).toHaveAttribute(
        'src',
        permit.elements.elementUrl({
          element,
          envId: STUB_ENV_ID,
          darkMode: false,
          tenantKey: key === 'accessRequest' ? 'default' : undefined,
          permitApiUrl: STUB_URL,
          embedUrl: STUB_EMBED_URL,
        }),
      );

      // The PDP's answers, as the policy gives them to the user's role.
      await page.getByRole('button', { name: 'Check document permissions' }).click();
      for (const action of DOCUMENT_ACTIONS) {
        const allowed = ROLE_PERMISSIONS[role].includes(action);
        await expect(page.getByRole('listitem').filter({ hasText: `${action}:` })).toHaveText(
          `${action}: ${allowed ? 'allowed' : 'denied'}`,
        );
      }
    });
  }
}

for (const embed of ['mount', 'iframe'] as const) {
  test(`Dark mode reaches the element, shown with ${embed}`, async ({ page }) => {
    await page.goto(hrefOf({ embed }, 'auditLogs'));
    await expect(elementIframe(page, 'auditLogs')).not.toHaveAttribute('src', /darkMode/);
    await page.getByRole('button', { name: 'Toggle dark mode' }).click();
    await expect(elementIframe(page, 'auditLogs')).toHaveAttribute('src', /darkMode=true/);
    await expectElementOf(page, 'alice@example.com', { key: 'auditLogs' });
  });
}
