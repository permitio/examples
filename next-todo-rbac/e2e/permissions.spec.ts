// One place that checks what each demo user may do with the tasks. The tests run in order and
// share the server's task list: the editor adds "Learn Playwright", the moderator renames it, and
// the paid editors add and remove a task of their own.
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const task = (page: Page, text: string) => page.getByText(text, { exact: true });

const checkbox = (page: Page, text: string) =>
  page.getByRole('checkbox', { name: `Completed: ${text}`, exact: true });

async function chooseUser(page: Page, name: string) {
  await page.goto('/');
  const picker = page.getByRole('combobox', { name: 'Choose User' });
  // The picker is disabled until the users load from Permit.
  await expect(picker).toBeEnabled();
  await picker.click();
  await page.getByRole('option', { name, exact: true }).click();
  // Every role may read: the list loads.
  await expect(task(page, 'Learn Next.js')).toBeVisible();
}

async function addTask(page: Page, text: string) {
  const add = page.getByRole('button', { name: 'Add task' });
  await expect(add).toBeDisabled();
  await page.getByPlaceholder('Task').fill(text);
  await expect(add).toBeEnabled();
  await add.click();
}

async function editTask(page: Page, original: string, edited: string) {
  await task(page, original).click();
  const input = page.getByRole('textbox', { name: 'Task text' });
  await expect(input).toHaveValue(original);
  await input.fill(edited);
  const save = page.getByRole('button', { name: 'Save' });
  await expect(save).toBeEnabled();
  await save.click();
}

async function cancelEdit(page: Page) {
  await page.getByRole('button', { name: 'Cancel' }).click();
}

async function deleteTask(page: Page, text: string) {
  const remove = page.getByRole('button', { name: `Delete ${text}`, exact: true });
  await expect(remove).toBeEnabled();
  await remove.click();
}

// click(), not check(): a denied change leaves the box as it was, which check() reports as an
// error.
async function markTask(page: Page, text: string) {
  const box = checkbox(page, text);
  await expect(box).toBeEnabled();
  await box.click();
}

async function expectMarked(page: Page, text: string, marked: boolean) {
  await expect(checkbox(page, text)).toBeChecked({ checked: marked });
}

// The page's error alert: Next.js's empty route announcer also has the alert role.
const errorAlert = (page: Page) =>
  page.getByRole('alert').filter({ has: page.getByRole('button', { name: 'Close' }) });

/** Permit denied the last action: the API's 403 shows as a `forbidden` alert, which we close. */
async function expectForbidden(page: Page) {
  const alert = errorAlert(page);
  await expect(alert).toHaveText('forbidden');
  await alert.getByRole('button', { name: 'Close' }).click();
  await expect(alert).toHaveCount(0);
}

/** Call it after an assertion that waits for the allowed change to show. */
async function expectNoError(page: Page) {
  await expect(errorAlert(page)).toHaveCount(0);
}

test.describe('Task permissions by role', () => {
  test('shows only the user picker until a user is chosen', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('combobox', { name: 'Choose User' })).toBeVisible();
    await expect(page.getByPlaceholder('Task')).toHaveCount(0);
  });

  test('lets a user (Equal Viewer) only read and mark tasks', async ({ page }) => {
    await chooseUser(page, 'Equal Viewer');

    await addTask(page, 'Learn Playwright');
    await expectForbidden(page);
    await expect(task(page, 'Learn Playwright')).toHaveCount(0);

    await editTask(page, 'Learn Next.js', 'Learn Playwright');
    await expectForbidden(page);
    await cancelEdit(page);
    await expect(task(page, 'Learn Playwright')).toHaveCount(0);

    await deleteTask(page, 'Learn Next.js');
    await expectForbidden(page);
    await expect(task(page, 'Learn Next.js')).toBeVisible();

    // Learn Next.js starts ticked: the user may untick it.
    await markTask(page, 'Learn Next.js');
    await expectMarked(page, 'Learn Next.js', false);
    await expectNoError(page);
  });

  test('lets an editor (Donkey Editor) only add tasks', async ({ page }) => {
    await chooseUser(page, 'Donkey Editor');

    await addTask(page, 'Learn Playwright');
    await expect(task(page, 'Learn Playwright')).toBeVisible();

    await editTask(page, 'Learn Playwright', 'Do not Learn Playwright');
    await expectForbidden(page);
    await cancelEdit(page);
    await expect(task(page, 'Do not Learn Playwright')).toHaveCount(0);

    await deleteTask(page, 'Learn Playwright');
    await expectForbidden(page);
    await expect(task(page, 'Learn Playwright')).toBeVisible();

    await markTask(page, 'Learn Next.js');
    await expectForbidden(page);
    await expectMarked(page, 'Learn Next.js', false);
  });

  test('lets a moderator (Goal Moderator) only edit tasks', async ({ page }) => {
    await chooseUser(page, 'Goal Moderator');

    await addTask(page, 'Learn Playwright and Next.js');
    await expectForbidden(page);
    await expect(task(page, 'Learn Playwright and Next.js')).toHaveCount(0);

    await editTask(page, 'Learn Playwright', 'Learn Playwright and Next.js');
    await expect(task(page, 'Learn Playwright and Next.js')).toBeVisible();

    await deleteTask(page, 'Learn Playwright and Next.js');
    await expectForbidden(page);
    await expect(task(page, 'Learn Playwright and Next.js')).toBeVisible();

    await markTask(page, 'Learn Next.js');
    await expectForbidden(page);
    await expectMarked(page, 'Learn Next.js', false);
  });

  test('lets a paid editor (Penny Paid) change only the tasks she added', async ({ page }) => {
    await chooseUser(page, 'Penny Paid');

    // Editors may add.
    await addTask(page, 'Write the ABAC rule');
    await expect(task(page, 'Write the ABAC rule')).toBeVisible();

    // The ABAC rule: a paid user may edit and mark her own task.
    await editTask(page, 'Write the ABAC rule', 'Test the ABAC rule');
    await expect(task(page, 'Test the ABAC rule')).toBeVisible();
    await markTask(page, 'Test the ABAC rule');
    await expectMarked(page, 'Test the ABAC rule', true);
    await expectNoError(page);

    // Not another user's task.
    await deleteTask(page, 'Learn Next.js');
    await expectForbidden(page);
    await expect(task(page, 'Learn Next.js')).toBeVisible();

    await editTask(page, 'Learn Playwright and Next.js', 'Not my task');
    await expectForbidden(page);
    await cancelEdit(page);
    await expect(task(page, 'Not my task')).toHaveCount(0);
  });

  test("keeps another paid editor (Percy Paid) off Penny Paid's task", async ({ page }) => {
    await chooseUser(page, 'Percy Paid');

    await deleteTask(page, 'Test the ABAC rule');
    await expectForbidden(page);
    await expect(task(page, 'Test the ABAC rule')).toBeVisible();
    await markTask(page, 'Test the ABAC rule');
    await expectForbidden(page);
    await expectMarked(page, 'Test the ABAC rule', true);

    // Penny deletes her own task.
    await chooseUser(page, 'Penny Paid');
    await deleteTask(page, 'Test the ABAC rule');
    await expect(task(page, 'Test the ABAC rule')).toHaveCount(0);
  });

  test('lets an admin (Thor Admin) add, edit, mark and delete tasks', async ({ page }) => {
    await chooseUser(page, 'Thor Admin');

    await addTask(page, 'Learn Playwright and Next.js and React');
    await expect(task(page, 'Learn Playwright and Next.js and React')).toBeVisible();

    await editTask(
      page,
      'Learn Playwright and Next.js and React',
      'Learn Playwright and Next.js and React and TypeScript',
    );
    await expect(task(page, 'Learn Playwright and Next.js and React and TypeScript')).toBeVisible();

    await deleteTask(page, 'Learn Playwright and Next.js and React and TypeScript');
    await expect(task(page, 'Learn Playwright and Next.js and React and TypeScript')).toHaveCount(
      0,
    );
    await deleteTask(page, 'Learn Playwright and Next.js');
    await expect(task(page, 'Learn Playwright and Next.js')).toHaveCount(0);

    await markTask(page, 'Learn Next.js');
    await expectMarked(page, 'Learn Next.js', true);
    await expectNoError(page);
  });

  test('keeps denied changes off the server', async ({ page }) => {
    // After everything above, the list is the three starting tasks, as the admin left it.
    await chooseUser(page, 'Equal Viewer');
    await expect(page.getByRole('checkbox', { name: /^Completed: / })).toHaveCount(3);
    await expectMarked(page, 'Learn Next.js', true);
  });
});
