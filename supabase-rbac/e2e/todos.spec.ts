import { expect, type Page, test } from '@playwright/test';
import { PERMIT_URL, supabaseApi } from '#e2e/env';

// Every run signs up new users, so the test also passes against a database from an earlier run.
const RUN = Date.now().toString(36);
const ADMIN = `admin-${RUN}@example.com`;
const EMPLOYEE = `employee-${RUN}@example.com`;
const PASSWORD = 'e2e-password-1';
const FIRST = `Write the RBAC post ${RUN}`;
const SECOND = `Review the policy ${RUN}`;

/** The browser logs a 403 as a failed resource: that is the denial the test expects. */
const EXPECTED_ERROR = /status of 403/;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (entry) => {
    if (entry.type() === 'error' && !EXPECTED_ERROR.test(entry.text())) errors.push(entry.text());
  });
  return errors;
}

async function signUp(page: Page, email: string): Promise<void> {
  await page.goto('/auth');
  await page.getByRole('tab', { name: 'sign up' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
}

async function expectPermissions(page: Page, allowed: Record<string, boolean>): Promise<void> {
  for (const [action, allow] of Object.entries(allowed)) {
    await expect(page.getByTestId(`can-${action}`)).toHaveText(`${allow ? '✓' : '✗'} ${action}`);
  }
}

function todoCard(page: Page, text: string) {
  return page.getByTestId('todo').filter({ hasText: text });
}

test('Permit decides what an Admin and an Employee may do with the to-dos', async ({ page }) => {
  // One story with six steps and two sign-ups, each a few Edge Function calls.
  test.setTimeout(90_000);
  const errors = watchErrors(page);

  await test.step('a new user is an Employee and Permit denies them create', async () => {
    await signUp(page, ADMIN);
    await expectPermissions(page, { create: false, update: true, delete: false });
    await page.getByLabel('New to-do').fill(FIRST);
    await page.getByRole('button', { name: 'Create to-do' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      `Permit denied: ${ADMIN} may not create to-dos.`,
    );
    await expect(todoCard(page, FIRST)).toHaveCount(0);
  });

  await test.step('promoted to Admin, as in the Permit console, they may create', async () => {
    const promoted = await fetch(`${PERMIT_URL}/e2e/promote`, {
      method: 'POST',
      body: JSON.stringify({ email: ADMIN }),
    });
    expect(promoted.status).toBe(200);
    await page.reload();
    await expectPermissions(page, { create: true, update: true, delete: true });
    for (const text of [FIRST, SECOND]) {
      await page.getByLabel('New to-do').fill(text);
      await page.getByRole('button', { name: 'Create to-do' }).click();
      await expect(todoCard(page, text)).toBeVisible();
    }
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  await test.step('signed out, anyone can read the to-dos but not change them', async () => {
    await page.getByRole('button', { name: 'Logout' }).click();
    await expect(page.getByRole('link', { name: 'sign in' })).toBeVisible();
    await expect(todoCard(page, FIRST)).toBeVisible();
    await expect(page.getByLabel('New to-do')).toHaveCount(0);
    await expect(todoCard(page, FIRST).getByRole('button')).toHaveCount(0);
  });

  await test.step('an Employee may edit and mark as done, but Permit denies delete', async () => {
    await signUp(page, EMPLOYEE);
    await expectPermissions(page, { create: false, update: true, delete: false });

    // The box follows the database, so it changes once the todos function answers.
    await todoCard(page, FIRST).getByRole('checkbox').click();
    await expect(todoCard(page, FIRST).getByRole('checkbox')).toBeChecked();
    await expect(todoCard(page, FIRST).getByText(FIRST)).toHaveClass(/done/);

    await todoCard(page, SECOND).getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Edit to-do').fill(`${SECOND}, edited`);
    await page.getByRole('button', { name: 'done', exact: true }).click();
    await expect(todoCard(page, `${SECOND}, edited`)).toBeVisible();

    await todoCard(page, FIRST).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      `Permit denied: ${EMPLOYEE} may not delete to-dos.`,
    );
    await page.reload();
    await expect(todoCard(page, FIRST)).toBeVisible();
  });

  await test.step('the Employee cannot skip Permit by writing the table directly', async () => {
    const { url, key } = supabaseApi();
    const token = await page.evaluate(() => {
      const stored = Object.entries(localStorage).find(([name]) => name.endsWith('-auth-token'));
      if (stored === undefined) throw new Error('No Supabase session in local storage.');
      return (JSON.parse(stored[1]) as { access_token: string }).access_token;
    });
    const headers = {
      apikey: key,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    };
    const insert = await fetch(`${url}/rest/v1/TODOS`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ todo: 'Sneaked in' }),
    });
    expect(insert.status).toBe(403);
    const remove = await fetch(`${url}/rest/v1/TODOS?todo=eq.${encodeURIComponent(FIRST)}`, {
      method: 'DELETE',
      headers,
    });
    expect(remove.status).toBe(403);
    await page.reload();
    await expect(todoCard(page, FIRST)).toBeVisible();
    await expect(todoCard(page, 'Sneaked in')).toHaveCount(0);
  });

  await test.step('the Admin may delete', async () => {
    await page.getByRole('button', { name: 'Logout' }).click();
    await page.getByRole('link', { name: 'sign in' }).click();
    await page.getByRole('tab', { name: 'sign in' }).click();
    await page.getByLabel('Email').fill(ADMIN);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expectPermissions(page, { create: true, update: true, delete: true });
    await todoCard(page, FIRST).getByRole('button', { name: 'Delete' }).click();
    await expect(todoCard(page, FIRST)).toHaveCount(0);
  });

  expect(errors).toEqual([]);
});
