import { expect, test, type Page } from '@playwright/test';

/** Browser errors, other than the 403s the test sets out to cause. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('403')) errors.push(msg.text());
  });
  return errors;
}

const listPicker = (page: Page) => page.getByRole('combobox', { name: 'List' });

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Log in' }).first().click();
  await page.getByRole('link', { name: `Sign in as ${email}` }).click();
  await expect(listPicker(page)).toBeVisible();
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page.getByText('Shared to-do lists, one tenant per list')).toBeVisible();
}

const tasks = (page: Page) => page.getByRole('list', { name: 'Tasks' }).getByRole('listitem');

async function addTask(page: Page, title: string) {
  const field = page.getByLabel('New task');
  await field.fill(title);
  await field.press('Enter');
}

async function chooseList(page: Page, title: string) {
  await listPicker(page).click();
  await page.getByRole('option', { name: title }).click();
}

test('each list is a tenant: its admin shares it, and a viewer may only read it', async ({
  page,
}) => {
  const errors = watchErrors(page);

  // Bob signs in once, so Alice can share with him. He gets a first list of his own.
  await signIn(page, 'bob@example.com');
  await expect(listPicker(page)).toHaveText(/My First Todo List/);
  await expect(page.getByText('admin', { exact: true })).toBeVisible();
  await signOut(page);

  // Alice renames her first list, adds tasks, ticks one, and shares the list with Bob as viewer.
  await signIn(page, 'alice@example.com');
  await page.getByRole('button', { name: 'List actions' }).click();
  await page.getByRole('menuitem', { name: 'Rename list' }).click();
  await page.getByLabel('List name').fill('Team launch');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(listPicker(page)).toHaveText(/Team launch/);
  await addTask(page, 'Write the release notes');
  await expect(tasks(page)).toHaveCount(1);
  await addTask(page, 'Book the venue');
  await expect(tasks(page)).toHaveCount(2);
  // The checkbox shows the server's state, so it changes once the update is saved.
  await page.getByLabel('Done: Write the release notes').click();
  await expect(page.getByLabel('Done: Write the release notes')).toBeChecked();
  await expect(page.getByText('Done: 1/2')).toBeVisible();

  await page.getByRole('button', { name: 'List actions' }).click();
  await page.getByRole('menuitem', { name: 'Share list' }).click();
  await page.getByLabel('Email').fill('bob@example.com');
  await page.getByRole('button', { name: 'Share' }).click();
  await expect(page.getByText('Shared with bob@example.com as viewer')).toBeVisible();
  await signOut(page);

  // Bob now sees Alice's list as a viewer: he reads its tasks, and Permit denies his changes.
  await signIn(page, 'bob@example.com');
  await chooseList(page, 'Team launch');
  await expect(page.getByText('viewer', { exact: true })).toBeVisible();
  await expect(tasks(page)).toHaveCount(2);
  await addTask(page, 'Bring cake');
  await expect(
    page.getByText('Failed to add the task: Forbidden: Permit denied task:create on this list'),
  ).toBeVisible();
  await expect(tasks(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Delete Book the venue' }).click();
  await expect(page.getByText('Permit denied task:delete on this list')).toBeVisible();
  await expect(tasks(page)).toHaveCount(2);

  // In his own list, in its own tenant, he is admin.
  await chooseList(page, 'My First Todo List');
  await addTask(page, 'Bring cake');
  await expect(tasks(page)).toHaveCount(1);

  expect(errors).toEqual([]);
});
