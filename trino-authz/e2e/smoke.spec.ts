import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * A visual smoke test of the dashboard for each persona of setup's policy: what each user sees,
 * which writes Trino lets through, and that the page logs no errors. The seed data is
 * postgres/init-db.sql; the expected rows and masks are the README's Personas table.
 */

const PROJECTS = ['Website Redesign', 'Mobile App', 'API Integration', 'Data Warehouse'];
const ACTIVE_PROJECTS = ['Website Redesign', 'Mobile App'];
const TASKS = [
  'Design homepage mockup',
  'Implement navigation',
  'Add contact form',
  'Set up the project',
  'User authentication',
  'API research',
  'Export old reports',
];
const TODO_TASKS = ['Add contact form', 'API research'];
const PROJECT_DESCRIPTION = 'Modernize the company website with a new UI and UX';
const TASK_DESCRIPTION = 'Create the responsive homepage design';
const masked = (text: string) => `${text.slice(0, 10)}...`;

/**
 * Collects what should fail the test: console errors, uncaught exceptions, failed requests, and
 * error answers other than the 403s the persona's denies are expected to produce.
 */
function watchProblems(page: Page, expected403: readonly string[]): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    // The browser logs every non-2xx fetch; the response handler below judges those.
    const isFetchStatus = message.text().startsWith('Failed to load resource');
    if (message.type() === 'error' && !isFetchStatus) problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('requestfailed', (request) => {
    problems.push(`request failed: ${request.method()} ${request.url()}`);
  });
  page.on('response', (response) => {
    if (response.status() < 400) return;
    const call = `${response.request().method()} ${new URL(response.url()).pathname}`;
    if (response.status() === 403 && expected403.includes(call)) return;
    problems.push(`${response.status()} for ${call}`);
  });
  return problems;
}

const panel = (page: Page, heading: 'Projects' | 'Tasks'): Locator =>
  page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: heading, exact: true }) });

/** Opens the dashboard and picks the user in the switcher, as a visitor would. */
async function openAs(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Trino authorization with Permit' }),
  ).toBeVisible();
  const user = page.getByRole('button', { name: new RegExp(`^${name}`) });
  await user.click();
  await expect(user).toHaveAttribute('aria-pressed', 'true');
}

/** Waits for the panel's rows and checks exactly `visible` of `all` show up. */
async function expectRows(
  list: Locator,
  all: readonly string[],
  visible: readonly string[],
): Promise<void> {
  await expect(list.getByRole('listitem')).toHaveCount(visible.length);
  for (const name of all) {
    const edit = list.getByRole('button', { name: `Edit ${name}`, exact: true });
    await expect(edit, name).toHaveCount(visible.includes(name) ? 1 : 0);
  }
}

test('admin sees every row in full and may create, edit and delete', async ({ page }) => {
  const problems = watchProblems(page, []);
  await openAs(page, 'Ada Admin');
  await expect(page.getByText('admin: Every project and task')).toBeVisible();

  const projects = panel(page, 'Projects');
  const tasks = panel(page, 'Tasks');
  await expectRows(projects, PROJECTS, PROJECTS);
  await expectRows(tasks, TASKS, TASKS);
  await expect(projects.getByText(PROJECT_DESCRIPTION, { exact: true })).toBeVisible();
  await expect(tasks.getByText(TASK_DESCRIPTION, { exact: true })).toBeVisible();

  await projects.getByRole('button', { name: 'New project' }).click();
  const form = page.getByRole('dialog', { name: 'New project' });
  await form.getByLabel('Name').fill('Smoke test project');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toContainText('Project created');
  await expect(projects.getByRole('listitem')).toHaveCount(PROJECTS.length + 1);

  await projects.getByRole('button', { name: 'Edit Smoke test project' }).click();
  await page
    .getByRole('dialog', { name: 'Edit project' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect(page.getByRole('status')).toContainText('Project updated');

  await projects.getByRole('button', { name: 'Delete Smoke test project' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('status')).toContainText('Project deleted');
  await expectRows(projects, PROJECTS, PROJECTS);

  expect(problems).toEqual([]);
});

test('editor sees every row and may edit, but Trino refuses a delete', async ({ page }) => {
  const problems = watchProblems(page, ['DELETE /api/tasks']);
  await openAs(page, 'Bob Editor');
  await expect(page.getByText('bob: Every project and task; may create and edit.')).toBeVisible();

  const projects = panel(page, 'Projects');
  const tasks = panel(page, 'Tasks');
  await expectRows(projects, PROJECTS, PROJECTS);
  await expectRows(tasks, TASKS, TASKS);
  await expect(tasks.getByText(TASK_DESCRIPTION, { exact: true })).toBeVisible();

  await tasks.getByRole('button', { name: 'Edit Implement navigation' }).click();
  await page
    .getByRole('dialog', { name: 'Edit task' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect(page.getByRole('status')).toContainText('Task updated');

  await tasks.getByRole('button', { name: 'Delete Export old reports' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  const denied = page.getByRole('main').getByRole('alert');
  await expect(denied).toContainText('Permission denied: you may not delete tasks');
  await expect(denied).toContainText('Access Denied');
  await expectRows(tasks, TASKS, TASKS);

  expect(problems).toEqual([]);
});

test('viewer sees filtered rows with masked descriptions, and may not edit', async ({ page }) => {
  const problems = watchProblems(page, ['PUT /api/projects']);
  await openAs(page, 'Alice Viewer');
  await expect(page.getByText('alice: Row filters: active projects only')).toBeVisible();

  const projects = panel(page, 'Projects');
  const tasks = panel(page, 'Tasks');
  await expectRows(projects, PROJECTS, ACTIVE_PROJECTS);
  await expectRows(
    tasks,
    TASKS,
    TASKS.filter((task) => !TODO_TASKS.includes(task)),
  );
  await expect(projects.getByText(masked(PROJECT_DESCRIPTION), { exact: true })).toBeVisible();
  await expect(projects.getByText(PROJECT_DESCRIPTION)).toHaveCount(0);
  await expect(tasks.getByText(masked(TASK_DESCRIPTION), { exact: true })).toBeVisible();
  await expect(tasks.getByText(TASK_DESCRIPTION)).toHaveCount(0);

  await projects.getByRole('button', { name: 'Edit Website Redesign' }).click();
  const form = page.getByRole('dialog', { name: 'Edit project' });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toContainText(
    'Permission denied: you may not update projects',
  );

  expect(problems).toEqual([]);
});

test('a user with no role gets no rows: Trino denies both queries', async ({ page }) => {
  const problems = watchProblems(page, ['GET /api/projects', 'GET /api/tasks']);
  await openAs(page, 'Dave No Role');
  await expect(page.getByText('dave: No role in Permit')).toBeVisible();

  for (const heading of ['Projects', 'Tasks'] as const) {
    const list = panel(page, heading);
    await expect(list.getByText('Trino denied this query')).toBeVisible();
    await expect(list.getByText('Access Denied: Cannot execute query')).toBeVisible();
    await expect(list.getByRole('listitem')).toHaveCount(0);
  }

  expect(problems).toEqual([]);
});
