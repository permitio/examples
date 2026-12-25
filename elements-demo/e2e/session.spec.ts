import { expect, type Page } from '@playwright/test';
import { test } from '@e2e/browser-test';
import { elementIframe, errorField, expectElementOf, hrefOf, LOGGED_IN } from '@e2e/page-helpers';
import { STUB_URL } from '@e2e/stub-settings';

const BOB = 'bob@example.com';
const COOKIES = ['elements-demo-session', 'permit_session'];

/** The logins and logouts that the page asks Permit for, in order. */
function watchPermit(page: Page): string[] {
  const calls: string[] = [];
  page.on('request', (request) => {
    const { origin, pathname } = new URL(request.url());
    const call = pathname.split('/').at(-1) ?? '';
    if (origin === STUB_URL && ['login_elements', 'logout'].includes(call)) calls.push(call);
  });
  return calls;
}

test('Logout ends both sessions, and the element is gone until the next login', async ({
  page,
  context,
}) => {
  const cookies = async () =>
    (await context.cookies()).map(({ name }) => name).filter((name) => COOKIES.includes(name));
  await page.goto(hrefOf({ user: BOB, method: 'cookie' }));
  await expectElementOf(page, BOB);
  expect((await cookies()).toSorted()).toEqual(COOKIES);

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByText('true: Permit confirmed the end of the session.')).toBeVisible();
  await expect(elementIframe(page)).toBeHidden();
  expect(await cookies()).toEqual([]);

  await page.getByRole('button', { name: 'Log in again' }).click();
  await expect(page.getByText(LOGGED_IN)).toBeVisible();
  await expectElementOf(page, BOB);
});

test('Logout after a reload ends the session of the earlier page', async ({ page, context }) => {
  await page.goto(hrefOf({ user: BOB }));
  await expectElementOf(page, BOB);
  const calls = watchPermit(page);
  // React runs the new page once Next.js prefetches its links. A click before that is lost.
  const isRunning = page.waitForRequest(
    (request) =>
      new URL(request.url()).searchParams.has('_rsc') &&
      new URL(request.frame().url()).pathname === '/logout',
  );
  await page.getByRole('link', { name: 'Reload, then log out' }).click();
  await expect(page.getByRole('heading', { name: 'Log out after a reload' })).toBeVisible();
  await isRunning;
  expect((await context.cookies(STUB_URL)).map(({ name }) => name)).toContain('permit_session');

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByText('true: Permit confirmed the end of the session.')).toBeVisible();
  expect(calls).toEqual(['logout']);
  expect(await context.cookies(STUB_URL)).toEqual([]);
});

test('Logout after a refused login ends the session of the login before it', async ({
  page,
  context,
}) => {
  await page.goto(hrefOf({ user: BOB }));
  await expectElementOf(page, BOB);
  await page.getByRole('link', { name: /^Erin Invited/ }).click();
  await expect(page.getByText('The login failed.')).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByText('true: Permit confirmed the end of the session.')).toBeVisible();
  expect(await context.cookies(STUB_URL)).toEqual([]);
});

test('Logout that fails says why, and can be tried again', async ({ page, problems }) => {
  await page.goto(hrefOf({ user: BOB }));
  await expectElementOf(page, BOB);
  await page.route('**/api/auth/session', (route) => route.fulfill({ status: 500 }), { times: 1 });
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(errorField(page, 'Message')).toHaveText("Could not end the app's session: HTTP 500");
  await expect(elementIframe(page)).toBeHidden();
  expect(problems.splice(0)).toEqual([expect.stringMatching(/^HTTP 500: DELETE /)]);

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByText('true: Permit confirmed the end of the session.')).toBeVisible();
});

test('Logout after a private browser login takes the element away, unconfirmed', async ({
  page,
}) => {
  await page.goto(hrefOf({ user: BOB, method: 'supportsPrivateBrowser' }));
  await expectElementOf(page, BOB);
  // It has no session cookie, so a new page has nothing to end.
  await expect(page.getByRole('link', { name: 'Reload, then log out' })).toBeHidden();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByText(/^false: there was no session to end/)).toBeVisible();
  await expect(elementIframe(page)).toBeHidden();
});

test('isConnected is true after the login, and false after the logout', async ({ page }) => {
  await page.goto(hrefOf({ user: BOB }));
  await expect(page.getByText('permit.elements.isConnected: true')).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByText('permit.elements.isConnected: false')).toBeVisible();
});

test('Tenant switch: a new login() replaces the session, without a logout', async ({ page }) => {
  const calls = watchPermit(page);
  await page.goto(hrefOf({ user: BOB }));
  await expectElementOf(page, BOB);
  await page.getByRole('link', { name: /^East Office/ }).click();
  await expect(page).toHaveURL(hrefOf({ user: BOB, tenant: 'east' }));
  await expectElementOf(page, BOB, { tenant: 'east' });
  expect(calls).toEqual(['login_elements', 'login_elements']);
});

test('one login serves every element page, with mount() and with elementUrl()', async ({
  page,
}) => {
  const calls = watchPermit(page);
  await page.goto(hrefOf({ user: BOB, method: 'bearer' }));
  await expectElementOf(page, BOB);
  await page.getByRole('navigation').getByRole('link', { name: 'Audit Logs' }).click();
  await expect(page).toHaveURL(hrefOf({ user: BOB, method: 'bearer' }, 'auditLogs'));
  await expectElementOf(page, BOB, { key: 'auditLogs' });

  await page.getByRole('link', { name: /^elementUrl/ }).click();
  await expect(page).toHaveURL(
    hrefOf({ user: BOB, method: 'bearer', embed: 'iframe' }, 'auditLogs'),
  );
  await expect(page.getByText('src/elements/ElementIframe.tsx')).toBeVisible();
  await expectElementOf(page, BOB, { key: 'auditLogs' });
  expect(calls).toEqual(['login_elements']);
});
