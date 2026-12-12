import { expect, type Page } from '@playwright/test';
import { test } from '@e2e/browser-test';
import {
  APP_URL,
  OIDC_STUB_ISSUER,
  OIDC_STUB_USER,
  STUB_EMBED_URL,
  STUB_ENV_ID,
  STUB_URL,
} from '@e2e/stub-settings';
import { elementUrl } from '@/lib/elements';
import { NEW_USER_ROLE, OIDC_USER } from '@/lib/oidc';
import { PAGES } from '@/lib/pages';
import { DOCUMENT_ACTIONS, ROLE_PERMISSIONS, TENANT } from '@/lib/personas';

const userManagement = `${PAGES.userManagement.href}?user=${OIDC_USER}`;
const signInPrompt = 'Sign in with your OIDC provider first.';

async function expectSignedOut(page: Page, title: string) {
  await expect(page.getByText(signInPrompt)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with OIDC' })).toBeVisible();
  await expect(page.locator(`iframe[title="${title}"]`)).toBeHidden();
}

test('a user signs in with OIDC, is synced to Permit, uses the Elements and signs out', async ({
  page,
  request,
}) => {
  const { title, element } = PAGES.userManagement;
  await page.goto(userManagement);
  await expect(page.getByRole('link', { name: /^Your account/ })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expectSignedOut(page, title);

  // The provider's sign-in page, then back through the callback to the page the sign-in began on.
  await page.getByRole('button', { name: 'Sign in with OIDC' }).click();
  await expect(
    page.getByRole('heading', { name: 'Fake OIDC provider (tests only)' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Sign in as Dana Scully' }).click();
  await expect(page).toHaveURL(`${APP_URL}${userManagement}`);

  // The frontendOnly login with the provider's ID token, and the element.
  await expect(page.getByText('Logged in to Permit Elements.')).toBeVisible();
  await expect(page.getByText(`"sub": "${OIDC_STUB_USER.sub}"`)).toBeVisible();
  await expect(page.getByText(`"iss": "${OIDC_STUB_ISSUER}"`)).toBeVisible();
  await expect(page.locator(`iframe[title="${title}"]`)).toHaveAttribute(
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

  // The app synced the user to Permit, with the new user's role.
  const synced = await request.get(`${STUB_URL}/e2e/users/${OIDC_STUB_USER.sub}`);
  expect(await synced.json()).toEqual({
    key: OIDC_STUB_USER.sub,
    email: OIDC_STUB_USER.email,
    first_name: OIDC_STUB_USER.given_name,
    last_name: OIDC_STUB_USER.family_name,
    roles: [NEW_USER_ROLE],
  });

  // The PDP decides for the signed-in user by that role.
  await page.getByRole('button', { name: 'Check document permissions' }).click();
  for (const action of DOCUMENT_ACTIONS) {
    const allowed = ROLE_PERMISSIONS[NEW_USER_ROLE].includes(action);
    await expect(page.getByRole('listitem').filter({ hasText: `${action}:` })).toHaveText(
      `${action}: ${allowed ? 'allowed' : 'denied'}`,
    );
  }

  // Another element page keeps the signed-in user.
  await page.getByRole('navigation').getByRole('link', { name: PAGES.auditLogs.title }).click();
  await expect(page).toHaveURL(`${APP_URL}${PAGES.auditLogs.href}?user=${OIDC_USER}`);
  await expect(page.getByText('Logged in to Permit Elements.')).toBeVisible();
  await expect(page.getByText(`"sub": "${OIDC_STUB_USER.sub}"`)).toBeVisible();

  // Signing out ends the Elements session and the provider's, then lands on the home page.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(`${APP_URL}/`);
  // Let the home page finish prefetching its links: leaving earlier aborts those requests.
  await page.waitForLoadState('networkidle');
  await page.goto(userManagement);
  await expectSignedOut(page, title);
});

test('a callback with no sign-in started in the tab fails with a way back', async ({ page }) => {
  await page.goto('/auth/callback?code=forged&state=forged');
  await expect(page.getByText('The sign-in failed.')).toBeVisible();
  await expect(page.getByText(/No sign-in was started in this tab/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to the home page' })).toBeVisible();
});

test('the demo users stay the default next to the OIDC sign-in', async ({ page }) => {
  await page.goto(PAGES.userManagement.href);
  await expect(page.getByRole('link', { name: /^Alice Admin/ })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(page.getByRole('link', { name: /^Your account/ })).not.toHaveAttribute(
    'aria-current',
  );
  await expect(page.getByText('Logged in to Permit Elements.')).toBeVisible();
});
