import { expect } from '@playwright/test';
import { test } from '@e2e/browser-test';
import { elementIframe, expectElementOf, hrefOf, LOGGED_IN } from '@e2e/page-helpers';
import { OIDC_STUB_USER, STUB_ENV_ID, STUB_URL } from '@e2e/stub-settings';
import { LOGIN_METHODS } from '@/lib/login-methods';
import { OIDC_USER } from '@/lib/oidc';

const BOB = 'bob@example.com';
const LOGIN_ROUTE = '/api/elements/login';

/** The request each login method gets its login with, and the header that has the user's JWT. */
const LOGIN_REQUESTS = {
  cookie: { httpMethod: 'GET', path: LOGIN_ROUTE, headers: [] },
  bearer: { httpMethod: 'POST', path: LOGIN_ROUTE, headers: ['authorization'] },
  header: { httpMethod: 'POST', path: LOGIN_ROUTE, headers: ['x-demo-session'] },
  frontendOnly: {
    httpMethod: 'POST',
    path: `/v2/auth/${STUB_ENV_ID}/elements_fe_login_as`,
    headers: [],
  },
  supportsPrivateBrowser: {
    httpMethod: 'POST',
    path: `${LOGIN_ROUTE}/private`,
    headers: ['authorization'],
  },
} as const;

for (const method of ['cookie', 'bearer', 'header', 'frontendOnly'] as const) {
  test(`${LOGIN_METHODS[method].title}: the element opens as the user`, async ({
    page,
    context,
  }) => {
    const { httpMethod, path, headers } = LOGIN_REQUESTS[method];
    const loginRequest = page.waitForRequest(
      (request) => new URL(request.url()).pathname === path && request.method() === httpMethod,
    );
    await page.goto(hrefOf({ user: BOB, method }));
    const sent = (await loginRequest).headers();
    expect(['authorization', 'x-demo-session'].filter((name) => name in sent)).toEqual(headers);
    await expect(page.getByText(LOGGED_IN)).toBeVisible();
    // The page shows the file that made this login.
    await expect(page.getByText(`loginMethod: '${method}'`)).toBeVisible();
    await expectElementOf(page, BOB);
    expect((await context.cookies(STUB_URL)).map(({ name }) => name)).toContain('permit_session');
  });
}

test('Private browser: mount() gives the element its session, without a cookie', async ({
  page,
  context,
}) => {
  const { path, headers } = LOGIN_REQUESTS.supportsPrivateBrowser;
  const loginRequest = page.waitForRequest((request) => new URL(request.url()).pathname === path);
  await page.goto(hrefOf({ user: BOB, method: 'supportsPrivateBrowser' }));
  expect((await loginRequest).headers()).toHaveProperty(headers[0]);
  await expectElementOf(page, BOB);
  expect(await context.cookies(STUB_URL)).toEqual([]);
  // The token can't reach an iframe of the page, so the demo doesn't offer it.
  await expect(page.getByRole('link', { name: /^elementUrl/ })).toBeHidden();

  // The next element, and the same one in dark mode, get it too, from the same login.
  await page.getByRole('navigation').getByRole('link', { name: 'Audit Logs' }).click();
  await expectElementOf(page, BOB, { key: 'auditLogs' });
  await page.getByRole('button', { name: 'Toggle dark mode' }).click();
  await expect(elementIframe(page, 'auditLogs')).toHaveAttribute('src', /darkMode=true/);
  await expectElementOf(page, BOB, { key: 'auditLogs' });
});

test('a user signed in with OIDC logs in through the login route', async ({ page }) => {
  await page.goto(hrefOf({ user: OIDC_USER, method: 'cookie' }));
  await page.getByRole('button', { name: 'Sign in with OIDC' }).click();
  await page.getByRole('link', { name: 'Sign in as Dana Scully' }).click();
  await expect(page).toHaveURL(hrefOf({ user: OIDC_USER, method: 'cookie' }));
  await expectElementOf(page, OIDC_STUB_USER.sub);

  await page.getByRole('link', { name: /^Bearer token/ }).click();
  await expect(page).toHaveURL(hrefOf({ user: OIDC_USER, method: 'bearer' }));
  await expectElementOf(page, OIDC_STUB_USER.sub);
});
