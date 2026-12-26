import { expect } from '@playwright/test';
import { test } from '@e2e/browser-test';
import { elementIframe, errorField, hrefOf, signInAs } from '@e2e/page-helpers';
import { LOGIN_METHODS } from '@/lib/login-methods';
import type { Selection } from '@/lib/selection';

const CAROL = 'carol@example.com';

/** Logins that fail, with what the error panel shows and the HTTP error the browser sees. */
const FAILURES: {
  name: string;
  selection: Partial<Selection>;
  panel: Record<string, string>;
  httpError?: RegExp;
}[] = [
  {
    name: 'a user without a role in the tenant, whom Permit refuses',
    selection: { user: CAROL, tenant: 'east' },
    panel: {
      Code: 'USER_NOT_FOUND',
      Status: '200',
      Message: 'User not found',
      'What to do': 'Sync the user to Permit and assign a role in the tenant.',
    },
  },
  {
    name: 'the same user, whom the login route refuses',
    selection: { user: CAROL, tenant: 'east', method: 'bearer' },
    panel: { Code: 'LOGIN_REFUSED', Status: '403' },
    httpError: /^HTTP 403: POST .*\/api\/elements\/login$/,
  },
  {
    name: 'the same with the cookie method, whose iframe gives the Elements SDK no status',
    selection: { user: CAROL, tenant: 'east', method: 'cookie' },
    panel: { Code: 'INVALID_RESPONSE', 'What to do': 'Check what your login route answers.' },
    httpError: /^HTTP 403: GET .*\/api\/elements\/login\?tenant=east$/,
  },
  {
    name: 'an expired JWT',
    selection: { user: 'olivia@example.com' },
    panel: {
      Code: 'LOGIN_REFUSED',
      Status: '400',
      Message: 'The JWT token could not be decoded',
    },
    httpError: /^HTTP 400: POST .*\/elements_fe_login_as$/,
  },
];

for (const { name, selection, panel, httpError } of FAILURES) {
  test(`Error panel: ${name}`, async ({ page, problems }) => {
    await page.goto(hrefOf(selection));
    await expect(page.getByText('The login failed.')).toBeVisible();
    for (const [field, value] of Object.entries(panel)) {
      await expect(errorField(page, field)).toHaveText(value);
    }
    await expect(elementIframe(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Log in again' })).toBeVisible();
    expect(problems.splice(0)).toEqual(
      httpError === undefined ? [] : [expect.stringMatching(httpError)],
    );
  });
}

/** Methods whose refusal comes from Permit's error page, on another origin than the API. */
for (const method of ['cookie', 'bearer', 'header'] as const) {
  test(`Error panel: the reason of Permit's error page, ${LOGIN_METHODS[method].title}`, async ({
    page,
  }) => {
    // A valid JWT of a user whom nobody synced to Permit.
    await signInAs(page, 'dave@example.com');
    await page.goto(hrefOf({ method }));
    await expect(errorField(page, 'Code')).toHaveText('USER_NOT_FOUND');
    await expect(errorField(page, 'Message')).toHaveText(
      'User not found. user_id=dave@example.com',
    );
    await expect(errorField(page, 'Status')).toBeHidden();
  });
}
