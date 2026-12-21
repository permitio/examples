/**
 * Browser smoke test of the task list, run by `pnpm test:e2e` against the mock PDP. Each persona
 * signs in with a session cookie made by Auth0's own testing helper, uses every task control, and
 * sees what the policy table in the README says: the allowed actions change the list, the denied
 * ones show `forbidden` and change nothing on the server.
 */
import { generateSessionCookie } from '@auth0/nextjs-auth0/testing';
import { test as base, expect, type Page } from '@playwright/test';
import { APP_URL, E2E_AUTH0_SECRET } from '#e2e/env';
import { PERSONAS, type Persona, type Role } from '#e2e/personas';

/** Whether each role may add, edit, tick and delete tasks: the README's policy table. */
const POLICY: Record<Role, { add: boolean; edit: boolean; tick: boolean; remove: boolean }> = {
  admin: { add: true, edit: true, tick: true, remove: true },
  manager: { add: true, edit: true, tick: true, remove: false },
  viewer: { add: false, edit: false, tick: false, remove: false },
};

const SEED_TASKS = ['Learn Next.js', 'Learn React', 'Learn Permit.io'];

/** What went wrong in the browser: console errors, uncaught errors and failed requests. */
interface Problems {
  console: string[];
  requests: string[];
}

const test = base.extend<{ problems: Problems }>({
  problems: async ({ page }, use) => {
    const problems: Problems = { console: [], requests: [] };
    page.on('console', (message) => {
      if (message.type() === 'error') problems.console.push(message.text());
    });
    page.on('pageerror', (error) => problems.console.push(`uncaught: ${error.message}`));
    page.on('requestfailed', (request) => {
      const path = new URL(request.url()).pathname;
      problems.requests.push(`${request.method()} ${path} ${request.failure()?.errorText}`);
    });
    page.on('response', (response) => {
      if (response.status() < 400) return;
      const path = new URL(response.url()).pathname;
      problems.requests.push(`${response.request().method()} ${path} ${response.status()}`);
    });
    await use(problems);
  },
});

async function signIn(page: Page, persona: Persona): Promise<void> {
  const value = await generateSessionCookie(
    {
      user: persona.user,
      tokenSet: {
        accessToken: 'e2e-access-token',
        idToken: 'e2e-id-token',
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      },
    },
    { secret: E2E_AUTH0_SECRET },
  );
  await page.context().addCookies([{ name: '__session', value, url: APP_URL }]);
}

/** Runs a UI action and returns the status of the /api/tasks request it sends. */
async function statusOf(page: Page, method: string, action: () => Promise<void>): Promise<number> {
  const response = page.waitForResponse(
    (candidate) =>
      new URL(candidate.url()).pathname === '/api/tasks' && candidate.request().method() === method,
  );
  await action();
  return (await response).status();
}

/** The response the API gives an action, and the alert the page shows for a denied one. */
async function expectOutcome(page: Page, status: number, allowed: boolean, ok: number) {
  expect(status).toBe(allowed ? ok : 403);
  // Next.js's empty route announcer is an alert too; the page's error alert is the one with text.
  const errorAlert = page.getByRole('alert').filter({ hasText: /\S/ });
  if (allowed) {
    await expect(errorAlert).toHaveCount(0);
  } else {
    await expect(errorAlert).toHaveText('forbidden');
  }
}

test('signed out: the login screen, and the API answers 401', async ({ page, problems }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'To-do list' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/auth/login');
  await expect(page.getByRole('textbox', { name: 'New task' })).toHaveCount(0);

  const api = await page.request.get('/api/tasks');
  expect(api.status()).toBe(401);
  expect(problems).toEqual({ console: [], requests: [] });
});

for (const persona of PERSONAS) {
  const may = POLICY[persona.role];

  test(`${persona.role}: the task list allows what the policy allows`, async ({
    page,
    problems,
  }, testInfo) => {
    await signIn(page, persona);
    await page.goto('/');
    await expect(page.getByText(`Signed in as ${persona.user.name}`)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Log out' })).toBeVisible();
    for (const text of SEED_TASKS) {
      await expect(page.getByText(text, { exact: true })).toBeVisible();
    }

    // Unique per run of the test: the server keeps the tasks of earlier runs and retries.
    const own = `${persona.role} task ${testInfo.repeatEachIndex}.${testInfo.retry}`;
    await page.getByRole('textbox', { name: 'New task' }).fill(own);
    const added = await statusOf(page, 'POST', () =>
      page.getByRole('button', { name: 'Add task' }).click(),
    );
    await expectOutcome(page, added, may.add, 201);
    await expect(page.getByText(own, { exact: true })).toHaveCount(may.add ? 1 : 0);

    // A role that may not add works on a seed task instead.
    let target = may.add ? own : 'Learn React';
    const ticked = await statusOf(page, 'PATCH', () =>
      page.getByRole('checkbox', { name: `Completed: ${target}` }).click(),
    );
    await expectOutcome(page, ticked, may.tick, 200);
    await expect(page.getByRole('checkbox', { name: `Completed: ${target}` })).toBeChecked({
      checked: may.tick,
    });

    await page.getByText(target, { exact: true }).click();
    await page.getByRole('textbox', { name: 'Task text' }).fill(`${target} edited`);
    const saved = await statusOf(page, 'PUT', () =>
      page.getByRole('button', { name: 'Save' }).click(),
    );
    await expectOutcome(page, saved, may.edit, 200);
    if (may.edit) {
      target = `${target} edited`;
    } else {
      await page.getByRole('button', { name: 'Cancel' }).click();
    }
    await expect(page.getByText(target, { exact: true })).toBeVisible();

    const removed = await statusOf(page, 'DELETE', () =>
      page.getByRole('button', { name: `Delete ${target}` }).click(),
    );
    await expectOutcome(page, removed, may.remove, 200);
    await expect(page.getByText(target, { exact: true })).toHaveCount(may.remove ? 0 : 1);

    // The server's list, not the page's state, shows that denied actions changed nothing.
    await page.reload();
    await expect(page.getByText(`Signed in as ${persona.user.name}`)).toBeVisible();
    await expect(page.getByText(target, { exact: true })).toHaveCount(may.remove ? 0 : 1);
    if (!may.remove) {
      await expect(page.getByRole('checkbox', { name: `Completed: ${target}` })).toBeChecked({
        checked: may.tick,
      });
    }
    for (const text of SEED_TASKS.filter((seed) => seed !== target)) {
      await expect(page.getByText(text, { exact: true })).toBeVisible();
    }

    const denied = [
      may.add ? [] : ['POST'],
      may.tick ? [] : ['PATCH'],
      may.edit ? [] : ['PUT'],
      may.remove ? [] : ['DELETE'],
    ].flat();
    expect(problems.requests).toEqual(denied.map((method) => `${method} /api/tasks 403`));
    expect(problems.console).toHaveLength(denied.length);
    for (const message of problems.console) expect(message).toContain('403');
  });
}
