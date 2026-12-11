import { expect, test as base, type Locator, type Page } from '@playwright/test';

/** An API call the test expects to fail, such as a deny: `403 GET /api/account/ron@weasley.me`. */
type Failure = `${number} ${'GET' | 'POST' | 'DELETE'} /api/${string}`;

interface Fixtures {
  /** Declares the failed API calls the test expects; any other failure fails the test. */
  expectFailures: (...failures: Failure[]) => void;
}

/**
 * Every test fails on a browser console error, an uncaught page error, a request that got no
 * answer, or an API call that failed and was not declared with `expectFailures`.
 */
const test = base.extend<Fixtures>({
  expectFailures: async ({ page }, use) => {
    const expected: string[] = [];
    const failures: string[] = [];
    const problems: string[] = [];
    page.on('response', (response) => {
      if (response.status() < 400) return;
      const { pathname } = new URL(response.url());
      const method = response.request().method();
      failures.push(`${response.status()} ${method} ${decodeURIComponent(pathname)}`);
    });
    page.on('console', (message) => {
      // Chromium logs every failed fetch; the responses above are checked one by one instead.
      const isFailedFetch = message.text().startsWith('Failed to load resource: the server');
      if (message.type() === 'error' && !isFailedFetch) problems.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    page.on('requestfailed', (request) =>
      problems.push(`no answer: ${request.method()} ${request.url()}`),
    );

    await use((...failures) => expected.push(...failures));

    expect(problems, 'console errors, page errors and unanswered requests').toEqual([]);
    expect(failures.toSorted(), 'failed requests').toEqual(expected.toSorted());
  },
});

const tab = (page: Page, name: string) => page.getByRole('tab', { name });
// Chakra's Alert has no ARIA role, so the error alerts are found by their Chakra class.
const deny = (page: Page) => page.locator('.chakra-alert__root').filter({ hasText: 'Not allowed' });
const changePlan = (scope: Page | Locator) => scope.getByRole('button', { name: 'Change plan' });

async function open(page: Page, tabName: 'Manager' | 'Representative' | 'Customer') {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Pink Mobile' })).toBeVisible();
  await tab(page, tabName).click();
  await expect(tab(page, tabName)).toHaveAttribute('aria-selected', 'true');
}

/** Opens the plan dialog, confirms the move to `next`, and waits for the dialog to close. */
async function confirmPlanChange(page: Page, sentence: string, next: 'VIP' | 'Standard') {
  await changePlan(page).click();
  const dialog = page.getByRole('dialog', { name: 'Change plan' });
  await expect(dialog).toContainText(sentence);
  await dialog
    .getByRole('button', { name: next === 'VIP' ? 'Upgrade to VIP' : 'Downgrade to Standard' })
    .click();
  await expect(dialog).toBeHidden();
}

test.describe('Manager: Albus Dumbledore', () => {
  test('sees each representative with their customers and assigns one', async ({
    page,
    expectFailures,
  }) => {
    await open(page, 'Manager');
    await expect(page.getByText('You are Albus Dumbledore, a manager.')).toBeVisible();

    const card = (name: string) =>
      page.locator('.chakra-card__root').filter({ has: page.getByText(name, { exact: true }) });
    const sirius = card('Sirius Black');
    const luna = card('Luna Lovegood');
    await expect(sirius).toContainText('Harry Potter, harry@potter.io');
    await expect(sirius).not.toContainText('Ron Weasley');
    await expect(luna).toContainText('Ron Weasley, ron@weasley.me');
    await expect(card('Albus Dumbledore')).toHaveCount(0);

    const siriusEmail = page.getByRole('textbox', {
      name: 'Customer email to assign to Sirius Black',
    });
    await siriusEmail.fill('ron@weasley.me');
    await sirius.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(sirius).toContainText('Ron Weasley, ron@weasley.me');
    await expect(siriusEmail).toHaveValue('');

    const ronRow = sirius.getByRole('listitem').filter({ hasText: 'Ron Weasley' });
    await ronRow.getByRole('button', { name: 'Unassign' }).click();
    await expect(sirius).not.toContainText('Ron Weasley');

    expectFailures('404 POST /api/representative/sirius@pink.mobile/nobody@pink.test');
    await siriusEmail.fill('nobody@pink.test');
    await sirius.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(deny(page)).toContainText(
      'There is no account nobody: nobody@pink.test is not a customer',
    );
  });
});

test.describe('Representative', () => {
  const pick = (page: Page, label: string, option: string) =>
    page.getByRole('combobox', { name: label }).selectOption({ label: option });

  test('Sirius opens and changes the plan of Harry, his customer, and nobody else', async ({
    page,
    expectFailures,
  }) => {
    await open(page, 'Representative');
    await pick(page, 'Select representative', 'Sirius Black');
    const customers = page.getByRole('combobox', { name: 'Select customer' });
    await expect(customers.getByRole('option')).toHaveText([
      'Select customer',
      'Harry Potter',
      'Hermione Granger',
      'Ron Weasley',
    ]);

    await pick(page, 'Select customer', 'Harry Potter');
    await expect(page.getByText('VIP', { exact: true })).toBeVisible();
    await confirmPlanChange(
      page,
      'Harry Potter is on the VIP plan. Move them to Standard?',
      'Standard',
    );
    await expect(page.getByText('Standard', { exact: true })).toBeVisible();
    await expect(deny(page)).toHaveCount(0);
    await confirmPlanChange(page, 'Harry Potter is on the Standard plan. Move them to VIP?', 'VIP');
    await expect(page.getByText('VIP', { exact: true })).toBeVisible();

    expectFailures(
      '403 GET /api/account/ron@weasley.me',
      '403 GET /api/account/hermione@granger.app',
    );
    await pick(page, 'Select customer', 'Ron Weasley');
    await expect(deny(page)).toContainText(
      'User sirius@pink.mobile is not authorized to view account ron',
    );
    await expect(changePlan(page)).toHaveCount(0);

    await pick(page, 'Select customer', 'Hermione Granger');
    await expect(deny(page)).toContainText('User hermione@granger.app is not an account owner');
    await expect(changePlan(page)).toHaveCount(0);
  });

  test('Luna opens Ron’s account but may not change the plan of a blocked customer', async ({
    page,
    expectFailures,
  }) => {
    expectFailures('403 POST /api/plan/ron@weasley.me/VIP', '403 GET /api/account/harry@potter.io');
    await open(page, 'Representative');
    await pick(page, 'Select representative', 'Luna Lovegood');

    await pick(page, 'Select customer', 'Ron Weasley');
    await expect(page.getByText('Standard', { exact: true })).toBeVisible();
    await confirmPlanChange(page, 'Ron Weasley is on the Standard plan. Move them to VIP?', 'VIP');
    await expect(deny(page)).toContainText(
      "You can't change plan for ron@weasley.me as their account is blocked",
    );
    await expect(page.getByText('Standard', { exact: true })).toBeVisible();

    await pick(page, 'Select customer', 'Harry Potter');
    await expect(deny(page)).toContainText(
      'User luna@pink.mobile is not authorized to view account harry',
    );
    await expect(changePlan(page)).toHaveCount(0);
  });
});

test.describe('Customer', () => {
  const pick = (page: Page, option: string) =>
    page.getByRole('combobox', { name: 'Select customer' }).selectOption({ label: option });

  test('Harry changes his own plan', async ({ page }) => {
    await open(page, 'Customer');
    await pick(page, 'Harry Potter');
    await expect(page.getByText('Name: Harry Potter')).toBeVisible();
    await expect(page.getByText('Email: harry@potter.io')).toBeVisible();
    await expect(page.getByText('VIP', { exact: true })).toBeVisible();

    await confirmPlanChange(
      page,
      'Harry Potter is on the VIP plan. Move them to Standard?',
      'Standard',
    );
    await expect(page.getByText('Standard', { exact: true })).toBeVisible();
    await expect(deny(page)).toHaveCount(0);
    await confirmPlanChange(page, 'Harry Potter is on the Standard plan. Move them to VIP?', 'VIP');
    await expect(page.getByText('VIP', { exact: true })).toBeVisible();
  });

  test('Ron, who is blocked, and Hermione, who owns no account, may not', async ({
    page,
    expectFailures,
  }) => {
    expectFailures(
      '403 POST /api/plan/ron@weasley.me/VIP',
      '403 POST /api/plan/hermione@granger.app/Standard',
    );
    await open(page, 'Customer');

    await pick(page, 'Ron Weasley');
    await confirmPlanChange(page, 'Ron Weasley is on the Standard plan. Move them to VIP?', 'VIP');
    await expect(deny(page)).toContainText(
      "You can't change plan for ron@weasley.me as their account is blocked",
    );
    await expect(page.getByText('Standard', { exact: true })).toBeVisible();

    await pick(page, 'Hermione Granger');
    await confirmPlanChange(
      page,
      'Hermione Granger is on the VIP plan. Move them to Standard?',
      'Standard',
    );
    await expect(deny(page)).toContainText('User hermione@granger.app is not an account owner');
    await expect(page.getByText('VIP', { exact: true })).toBeVisible();
  });
});

test.describe('API routes the tabs never call as these personas', () => {
  const call = (persona: string) => ({ headers: { 'X-User': persona } });

  test('deny what the policy denies', async ({ request }) => {
    const listUsers = await request.get('/api/user', call('harry@potter.io'));
    expect(listUsers.status()).toBe(403);
    const listRepresentatives = await request.get(
      '/api/representative',
      call('sirius@pink.mobile'),
    );
    expect(listRepresentatives.status()).toBe(403);
    const assign = await request.post(
      '/api/representative/luna%40pink.mobile/harry%40potter.io',
      call('sirius@pink.mobile'),
    );
    expect(assign.status()).toBe(403);
    const anonymous = await request.get('/api/user');
    expect(anonymous.status()).toBe(401);
  });
});
