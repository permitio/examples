import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from '@e2e/browser-test';
import { errorField, expectElementOf, signInAs } from '@e2e/page-helpers';
import { STUB_INVITES_URL } from '@e2e/stub-settings';

/** The browsers share the stand-in, so each test invites a user of its own. */
async function inviteSomeone(request: APIRequestContext) {
  const email = `erin-${randomUUID()}@example.com`;
  const response = await request.post(STUB_INVITES_URL, { data: { email } });
  const { code } = (await response.json()) as { code: string };
  return { email, code };
}

async function accept(page: Page, code: string) {
  await page.goto(`/invite?invite_code=${code}`);
  await page.getByRole('button', { name: 'Accept the invitation' }).click();
}

test('Invitation: the invited user accepts it, and can log in', async ({ page, request }) => {
  const { email, code } = await inviteSomeone(request);
  await signInAs(page, email);
  await accept(page, code);
  await expect(page.getByText(`Welcome, ${email}.`)).toBeVisible();
  await page.getByRole('link', { name: 'open User Management' }).click();
  await expectElementOf(page, email);
});

test('Invitation: 400, accepted already', async ({ page, request, problems }) => {
  const { email, code } = await inviteSomeone(request);
  await signInAs(page, email);
  await accept(page, code);
  await expect(page.getByText(`Welcome, ${email}.`)).toBeVisible();
  await page.getByRole('button', { name: 'Accept the invitation' }).click();
  await expectRefusal(page, 400, `User invite ${code} is already approved`);
  expect(problems.splice(0)).toEqual([expect.stringMatching(/^HTTP 400: /)]);
});

test('Invitation: 403 for another user, 401 for an expired JWT', async ({
  page,
  request,
  problems,
}) => {
  const { code } = await inviteSomeone(request);
  await accept(page, code);
  await expectRefusal(page, 403, 'This token cannot approve this invite');
  await page.getByRole('link', { name: 'Olivia Expired' }).click();
  await expect(errorField(page, 'Code')).toBeHidden();
  await page.getByRole('button', { name: 'Accept the invitation' }).click();
  await expectRefusal(page, 401, 'Invalid token.');
  expect(problems.splice(0)).toEqual([
    expect.stringMatching(/^HTTP 403: /),
    expect.stringMatching(/^HTTP 401: /),
  ]);
});

test('Invitation: 404, no such invitation', async ({ page, problems }) => {
  const code = randomUUID();
  await accept(page, code);
  await expectRefusal(page, 404, `No invite ${code}`);
  expect(problems.splice(0)).toEqual([expect.stringMatching(/^HTTP 404: /)]);
});

test('Invitation: 422, whose detail is a list', async ({ page, request, problems }) => {
  const { code } = await inviteSomeone(request);
  await signInAs(page, 'not-an-address');
  await accept(page, code);
  await expectRefusal(page, 422, /"msg":"value is not a valid email address"/);
  expect(problems.splice(0)).toEqual([expect.stringMatching(/^HTTP 422: /)]);
});

test('Invitation: a link without a code', async ({ page }) => {
  await accept(page, '');
  await expect(page.getByText('This invitation link is not valid.', { exact: true })).toBeVisible();
  await expect(errorField(page, 'Code')).toHaveText('INVALID_OPTIONS');
});

async function expectRefusal(page: Page, status: number, detail: string | RegExp) {
  await expect(page.getByText('Permit refused the invitation.', { exact: true })).toBeVisible();
  await expect(errorField(page, 'Code')).toHaveText('APPROVE_REFUSED');
  await expect(errorField(page, 'Status')).toHaveText(String(status));
  await expect(errorField(page, 'Detail')).toHaveText(detail);
}
