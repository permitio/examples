import { expect, type Page, test } from '@playwright/test';
import { DEMO_TICKETS } from '#src/demo-data';

function subject(n: string): string {
  const ticket = DEMO_TICKETS.find((t) => t.id.endsWith(n));
  if (ticket === undefined) throw new Error(`No demo ticket ${n}: update the test`);
  return ticket.subject;
}
const [T101, T102, T201, T202] = ['101', '102', '201', '202'].map(subject) as [
  string,
  string,
  string,
  string,
];

/**
 * Collects console errors and failed requests. A 403 the test expects (the page calls the API
 * whatever the user's role) is left out, with the browser's console line about it.
 */
function watchProblems(page: Page, expected403 = 0) {
  const problems: string[] = [];
  let seen403 = 0;
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    if (msg.text().includes('status of 403')) return;
    problems.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('requestfailed', (req) => problems.push(`request failed: ${req.url()}`));
  page.on('response', (res) => {
    if (res.status() === 403) seen403 += 1;
    else if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });
  return () => {
    if (seen403 !== expected403) problems.push(`expected ${expected403} 403s, got ${seen403}`);
    return problems;
  };
}

async function signInAs(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name }).click();
  await expect(page.locator('#username')).toHaveText(name);
}

const rows = (page: Page) => page.locator('#tickets tr');
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });
const lastResponse = (page: Page) =>
  page.getByRole('list', { name: 'Responses' }).locator('li').first();

test('signed out: the page offers the demo users and sign-in', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Support desk');
  await expect(page.getByRole('list', { name: 'Demo users' }).getByRole('button')).toHaveCount(6);
  await expect(page.locator('#signed-in')).toBeHidden();
  expect(problems()).toEqual([]);
});

for (const [name, company, roles, visible] of [
  ['Sara Admin', 'Company A', 'viewer, admin', [T101, T102]],
  ['Mark Agent', 'Company A', 'agent', [T101, T102]],
  ['Lisa Customer', 'Company A', 'customer', [T101]],
  ['David Customer', 'Company B', 'customer', [T201]],
] as const) {
  test(`${name} sees ${visible.length} tickets with both filters`, async ({ page }) => {
    const problems = watchProblems(page);
    await signInAs(page, name);
    await expect(page.getByRole('list', { name: 'Your companies' })).toHaveText(
      `${company}${roles}`,
    );
    for (const filter of ['query', 'bulk-check']) {
      await page.locator('#filter').selectOption(filter);
      await expect(rows(page).locator('td:first-child')).toHaveText([...visible]);
    }
    for (const hidden of [T101, T102, T201, T202].filter((t) => !visible.includes(t as never)))
      await expect(row(page, hidden)).toHaveCount(0);
    expect(problems()).toEqual([]);
  });
}

test('a customer may not resolve its ticket, but may create one and then read it', async ({
  page,
}) => {
  const problems = watchProblems(page, 1);
  await signInAs(page, 'Lisa Customer');
  await row(page, T101).getByRole('button', { name: 'Resolve' }).click();
  await expect(lastResponse(page)).toContainText('403 Permission denied');
  await expect(lastResponse(page)).toHaveAttribute('data-allowed', 'false');
  await expect(row(page, T101)).toContainText('open');

  const form = page.locator('#ticket-form');
  await form.getByLabel('Subject').fill('Printer on fire');
  await form.getByLabel('Description').fill('Smoke is coming out of it.');
  await form.getByRole('button', { name: 'Create ticket' }).click();
  await expect(lastResponse(page)).toHaveText('POST /api/tickets: 201 Ticket created successfully');
  await expect(rows(page).locator('td:first-child')).toHaveText([T101, 'Printer on fire']);
  expect(problems()).toEqual([]);
});

test('an agent may resolve a ticket but not delete it', async ({ page }) => {
  const problems = watchProblems(page, 1);
  await signInAs(page, 'Mark Agent');
  await row(page, T102).getByRole('button', { name: 'Resolve' }).click();
  await expect(lastResponse(page)).toContainText('200 Ticket updated successfully');
  await expect(row(page, T102)).toContainText('resolved');
  await row(page, T102).getByRole('button', { name: 'Delete' }).click();
  await expect(lastResponse(page)).toContainText('403 Permission denied');
  await expect(row(page, T102)).toHaveCount(1);
  expect(problems()).toEqual([]);
});

test('an admin may delete a ticket and add a member, who then sees the tickets', async ({
  page,
}) => {
  const problems = watchProblems(page);
  await signInAs(page, 'Sara Admin');
  await row(page, T102).getByRole('button', { name: 'Delete' }).click();
  await expect(lastResponse(page)).toContainText('200 Ticket deleted successfully');
  await expect(row(page, T102)).toHaveCount(0);

  const form = page.locator('#member-form');
  await form.getByLabel('Email').fill('emma@company-b.example');
  await form.getByLabel('Role').selectOption('agent');
  await form.getByRole('button', { name: 'Add member' }).click();
  await expect(lastResponse(page)).toContainText('201 Member added successfully');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await signInAs(page, 'Emma Agent');
  // Lisa's ticket from the test above is in Company A too.
  await expect(rows(page).locator('td:first-child')).toHaveText([
    T101,
    T201,
    T202,
    'Printer on fire',
  ]);
  expect(problems()).toEqual([]);
});

test('a new user signs up, sees nothing, and creates a company it is admin of', async ({
  page,
}) => {
  const problems = watchProblems(page);
  await page.goto('/');
  const form = page.locator('#register-form');
  await form.getByLabel('Username').fill('Nina Newcomer');
  await form.getByLabel('Email').fill('nina@example.com');
  await form.getByLabel('Password').fill('long-enough');
  await form.getByRole('button', { name: 'Sign up' }).click();
  await expect(page.locator('#username')).toHaveText('Nina Newcomer');
  await expect(page.locator('#no-tickets')).toBeVisible();

  await page.locator('#company-form').getByLabel('Name').fill('Nina Inc');
  await page.getByRole('button', { name: 'Create company' }).click();
  await expect(page.getByRole('list', { name: 'Your companies' })).toHaveText(
    'Nina Incviewer, admin',
  );
  expect(problems()).toEqual([]);
});
