import { type Browser, expect, type Page, test } from '@playwright/test';

/** A fresh account for each run, so the test can run again on the same database. */
const RUN = Date.now().toString(36);
const ALICE = { name: `alice-${RUN}`, email: `alice-${RUN}@example.com` };
const BOB = { name: `bob-${RUN}`, email: `bob-${RUN}@example.com` };
const PASSWORD = `password-${RUN}`;
const QUESTION = `Tabs or spaces? (${RUN})`;

/** A new browser page that fails the test on any console error. */
async function newPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') throw new Error(`console error: ${message.text()}`);
  });
  page.on('pageerror', (error) => {
    throw error;
  });
  return page;
}

async function signUp(page: Page, user: { name: string; email: string }): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Log In' }).click();
  await page.getByRole('button', { name: 'Need an account?' }).click();
  await page.getByLabel('Username').fill(user.name);
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign Up' }).click();
  await expect(page.getByTestId('signed-in-as')).toHaveText(`@${user.name}`);
}

function card(page: Page) {
  return page.getByTestId('poll-card').filter({ hasText: QUESTION });
}

test.describe.configure({ mode: 'serial' });

test('a visitor sees the polls but must log in to open one', async ({ browser }) => {
  const page = await newPage(browser);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Active Polls' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Past Polls' })).toBeVisible();
  await page.goto('/polls/manage');
  await expect(page.getByRole('heading', { name: 'User is unauthenticated' })).toBeVisible();
});

test('the creator can edit and delete their poll but not vote on it', async ({ browser }) => {
  const page = await newPage(browser);
  await signUp(page, ALICE);

  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Manage Polls' }).click();
  await page.getByRole('button', { name: 'New Poll' }).click();
  await page.getByLabel('Poll Question').fill(QUESTION);
  await page.getByLabel('Option 1').fill('Tabs');
  await page.getByLabel('Option 2').fill('Spaces');
  const nextWeek = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  await page.getByLabel('Expiration Date').fill(nextWeek);
  await page.getByRole('button', { name: 'Create Poll' }).click();
  await expect(page.getByText('Poll created successfully!')).toBeVisible({ timeout: 20_000 });

  // Permit: the creator role on this poll allows update and delete.
  await expect(card(page).getByRole('button', { name: /^Edit/ })).toBeVisible();
  await expect(card(page).getByRole('button', { name: /^Delete/ })).toBeVisible();

  await card(page).getByRole('link', { name: QUESTION }).click();
  await expect(page.getByRole('heading', { name: QUESTION })).toBeVisible();
  // Permit: the vote rule covers only polls by others.
  await expect(page.getByTestId('vote-denied')).toHaveText('You cannot vote on your own poll');
  await expect(page.getByRole('button', { name: 'Tabs' })).toBeDisabled();
});

test('another user can vote once, and cannot edit or delete the poll', async ({ browser }) => {
  const page = await newPage(browser);
  await signUp(page, BOB);

  await expect(card(page)).toBeVisible();
  await expect(card(page).getByText('0 votes')).toBeVisible();
  await expect(card(page).getByRole('button')).toHaveCount(0);

  await card(page).getByRole('link', { name: QUESTION }).click();
  const tabs = page.getByRole('button', { name: 'Tabs' });
  await expect(tabs).toBeEnabled();
  await expect(page.getByTestId('vote-denied')).toHaveCount(0);
  await tabs.click();
  await expect(page.getByText('You voted on this poll.')).toBeVisible();
  await expect(page.getByText('1 votes - 100%')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Spaces' })).toHaveCount(0);
});

test('the creator edits, then deletes the poll', async ({ browser }) => {
  const page = await newPage(browser);
  await page.goto('/');
  await page.getByRole('button', { name: 'Log In' }).click();
  await page.getByLabel('Email').fill(ALICE.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('dialog').getByRole('button', { name: 'Log In' }).click();
  await expect(page.getByTestId('signed-in-as')).toHaveText(`@${ALICE.name}`);

  await expect(card(page).getByText('1 votes')).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept(`${QUESTION} (edited)`));
  await card(page).getByRole('button', { name: /^Edit/ }).click();
  await expect(card(page).getByRole('link', { name: `${QUESTION} (edited)` })).toBeVisible();

  page.once('dialog', (dialog) => void dialog.accept());
  await card(page)
    .getByRole('button', { name: /^Delete/ })
    .click();
  await expect(card(page)).toHaveCount(0);
});
