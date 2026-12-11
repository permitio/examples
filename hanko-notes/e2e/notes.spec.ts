/**
 * The smoke test of the running app (README "Tests"): each persona signs in through the local
 * Hanko, opens the notes board and the account menu, and does what the Permit policy allows and
 * denies. Alice is an admin, Bob a user (e2e/pdp-mock/fixture.json). Every test fails on a console
 * error, an uncaught page error, a failed request or an HTTP error the test did not expect.
 */
import { test as base, expect, type Locator, type Page, type Response } from '@playwright/test';
import { logOut, openAccountMenu, signIn, signUp } from '#e2e/hanko';

const ALICE = 'alice@example.com';
const BOB = 'bob@example.com';
const DENIED = 'You are not allowed to access this resource.';
const NOTE_PATH = /^\/api\/notes\/[^/]+$/;

interface Watch {
  /** Lets a 403 answer to `method` on one note through: a denial the test expects. */
  expectDenied(method: 'PUT' | 'DELETE'): void;
}

const test = base.extend<{ watch: Watch }>({
  watch: [
    async ({ page }, use) => {
      const problems: string[] = [];
      const consoleErrors: string[] = [];
      const denials = new Set<string>();
      let denied = 0;
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('pageerror', (error) => problems.push(`Page error: ${error.message}`));
      page.on('requestfailed', (request) => {
        const reason = request.failure()?.errorText ?? 'unknown';
        problems.push(`Request failed: ${request.method()} ${request.url()} (${reason})`);
      });
      page.on('response', (response) => {
        if (response.status() < 400) return;
        const method = response.request().method();
        const path = new URL(response.url()).pathname;
        if (response.status() === 403 && denials.has(method) && NOTE_PATH.test(path)) {
          denied += 1;
          return;
        }
        problems.push(`HTTP ${response.status()}: ${method} ${response.url()}`);
      });
      await use({ expectDenied: (method) => denials.add(method) });
      // Chromium logs each 4xx response as a console error; only the expected 403s may show.
      const expectedConsole = (text: string) => denied > 0 && text.includes('status of 403');
      problems.push(...consoleErrors.filter((text) => !expectedConsole(text)));
      expect(problems, 'console errors, page errors and failed requests').toEqual([]);
    },
    { auto: true },
  ],
});

test.describe.configure({ mode: 'serial' });

/** The card of the note titled `title`. */
function card(page: Page, title: string): Locator {
  return page
    .locator('.MuiPaper-root')
    .filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) });
}

function noteRequest(method: string): (response: Response) => boolean {
  return (response) =>
    response.request().method() === method && NOTE_PATH.test(new URL(response.url()).pathname);
}

async function createNote(page: Page, title: string, text: string): Promise<void> {
  await page.getByRole('button', { name: 'New note' }).click();
  const form = page.locator('form');
  await form.getByLabel('Title').fill(title);
  await form.getByLabel('Text').fill(text);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  await expect(card(page, title)).toContainText(text);
  await expect(card(page, title).getByText('You', { exact: true })).toBeVisible();
}

/** Opens the edit form of a note, saves `text` and resolves to the PUT's status. */
async function editNote(page: Page, title: string, text: string): Promise<number> {
  await card(page, title)
    .getByRole('button', { name: `Edit ${title}` })
    .click();
  const form = page.locator('form');
  await form.getByLabel('Text').fill(text);
  const put = page.waitForResponse(noteRequest('PUT'));
  await form.getByRole('button', { name: 'Save' }).click();
  return (await put).status();
}

/** Clicks a note's delete button and resolves to the DELETE's status. */
async function deleteNote(page: Page, title: string): Promise<number> {
  const response = page.waitForResponse(noteRequest('DELETE'));
  await card(page, title)
    .getByRole('button', { name: `Delete ${title}` })
    .click();
  return (await response).status();
}

test('a signed-out visitor gets the Hanko sign-in page', async ({ page }) => {
  await page.goto('/notes');
  await expect(page).toHaveURL(/\/auth\/login$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Your account' })).toHaveCount(0);
  expect((await page.request.get('/api/notes')).status()).toBe(401);
});

test('Alice (admin) signs up, writes a note and opens her account menu', async ({ page }) => {
  await signUp(page, ALICE);
  await expect(page.getByRole('banner')).toContainText(ALICE);
  await expect(page.getByRole('heading', { level: 1, name: 'Notes' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No notes yet' })).toBeVisible();

  await createNote(page, 'Groceries', 'Milk and eggs');
  const groceries = card(page, 'Groceries');
  await expect(groceries.getByRole('button', { name: 'Edit Groceries' })).toBeVisible();
  await expect(groceries.getByRole('button', { name: 'Delete Groceries' })).toBeVisible();

  const menu = await openAccountMenu(page);
  for (const section of ['Emails', 'Passkeys', 'Sessions']) {
    await expect(menu.getByRole('heading', { level: 1, name: section })).toBeVisible();
  }
  await expect(menu.getByRole('radio', { name: `${ALICE} - primary` })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await logOut(page);
});

test("Bob (user) may change his own notes but not Alice's", async ({ page, watch }) => {
  await signUp(page, BOB);
  await expect(page.getByRole('banner')).toContainText(BOB);
  const groceries = card(page, 'Groceries');
  await expect(groceries.getByText(ALICE, { exact: true })).toBeVisible();
  await createNote(page, 'Standup', 'Ship the release');

  // Edit and delete show on every note; Permit denies them on Alice's.
  watch.expectDenied('DELETE');
  expect(await deleteNote(page, 'Groceries')).toBe(403);
  await expect(page.getByRole('alert').filter({ hasText: DENIED })).toBeVisible();
  await expect(groceries).toBeVisible();

  watch.expectDenied('PUT');
  expect(await editNote(page, 'Groceries', 'Cake')).toBe(403);
  const form = page.locator('form');
  await expect(form.getByRole('alert')).toHaveText(DENIED);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(groceries).toContainText('Milk and eggs');

  expect(await editNote(page, 'Standup', 'Ship the release on Friday')).toBe(200);
  await expect(card(page, 'Standup')).toContainText('Ship the release on Friday');

  await createNote(page, 'Scratch', 'Delete me');
  expect(await deleteNote(page, 'Scratch')).toBe(204);
  await expect(card(page, 'Scratch')).toHaveCount(0);
  await logOut(page);
});

test("Alice (admin) may change and delete Bob's notes", async ({ page }) => {
  await signIn(page, ALICE);
  const standup = card(page, 'Standup');
  await expect(standup.getByText(BOB, { exact: true })).toBeVisible();

  expect(await editNote(page, 'Standup', 'Reviewed by Alice')).toBe(200);
  await expect(standup).toContainText('Reviewed by Alice');

  expect(await deleteNote(page, 'Standup')).toBe(204);
  await expect(standup).toHaveCount(0);
  await expect(card(page, 'Groceries')).toBeVisible();
});
