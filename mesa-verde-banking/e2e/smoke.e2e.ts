import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { accountKeyFor, CURRENCY, demoBalance } from '@/lib/accounts';
import { formatMoney } from '@/lib/format';
import { DEMO_PASSWORD, PERSONAS } from '@/lib/personas';

/**
 * The visual smoke test: each demo persona signs in, opens their accounts, and sees exactly the
 * actions, balance and transactions main.tf gives their role there. In CI the app runs against
 * e2e/permit-mock.ts; all but the Permit Elements test also pass against a real Permit environment
 * set up by setup.
 */

const ALICE = 'alice@mesaverde.example';
const BOB = 'bob@mesaverde.example';
const CAROL = 'carol@mesaverde.example';
const DAVE = 'dave@mesaverde.example';
const ALICE_ACCOUNT = accountKeyFor(ALICE);

const ACTIONS = [
  'Send Wire Transfer',
  'Manage Account Users',
  'Request Access to Transactions',
  'Review Wire Transfers',
] as const;
type Action = (typeof ACTIONS)[number];

const PHONE = { width: 360, height: 740 };

/** Requests that fail when the browser drops them on navigation, which is not an error. */
const ABORTED = 'net::ERR_ABORTED';

/**
 * Every test fails on a browser console error, an uncaught page error, or a request that failed or
 * answered 4xx/5xx. No page request should be refused: the UI asks for permissions first and does
 * not call what the user may not use. The expected 403s are checked through the API instead.
 */
const test = base.extend<{ browserProblems: string[] }>({
  browserProblems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('response', (response) => {
        if (response.status() >= 400) {
          problems.push(
            `HTTP ${response.status()}: ${response.request().method()} ${response.url()}`,
          );
        }
      });
      page.on('requestfailed', (request) => {
        const reason = request.failure()?.errorText ?? 'unknown';
        if (reason !== ABORTED) problems.push(`request failed (${reason}): ${request.url()}`);
      });
      await use(problems);
      expect(problems, 'browser errors and failed requests').toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * Signs in through Better Auth's API, which shares the page's cookies. Better Auth allows three
 * sign-ins in 10 seconds from one address, so a refused one waits for the time it names and
 * retries.
 */
async function signIn(page: Page, baseURL: string | undefined, email: string): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await page.request.post('/api/auth/sign-in/email', {
      data: { email, password: DEMO_PASSWORD },
      headers: { origin: baseURL ?? '' },
    });
    if (response.status() !== 429) {
      expect(response.status(), `sign-in for ${email}`).toBe(200);
      return;
    }
    const seconds = Number(response.headers()['x-retry-after'] ?? '10');
    await page.waitForTimeout((seconds + 1) * 1000);
  }
  throw new Error(`The sign-in for ${email} stayed rate limited`);
}

async function openAccountPage(page: Page, email: string): Promise<void> {
  await page.goto('/account');
  await expect(page.getByRole('banner')).toContainText(email);
}

/** Picks an account in the account dropdown, by its label: `<owner email> (<role>)`. */
async function switchAccount(page: Page, label: string): Promise<void> {
  await page.getByRole('combobox').first().click();
  await page.getByTitle(label, { exact: true }).click();
  await expect(page.getByTitle(label, { exact: true }).first()).toBeVisible();
}

/** The account's toolbar shows exactly these actions. */
async function expectActions(page: Page, visible: readonly Action[]): Promise<void> {
  // The buttons all come from one bulk check, so once one shows, the rest are decided.
  for (const name of visible) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  for (const name of ACTIONS.filter((action) => !visible.includes(action))) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
}

async function expectBalance(page: Page, account: string): Promise<void> {
  await expect(page.getByText(formatMoney(CURRENCY, demoBalance(account)))).toBeVisible();
}

/** A transaction row with its description and signed amount, e.g. `-£120.00`. */
async function expectTransaction(page: Page, description: string, amount: string): Promise<void> {
  const row = page.getByRole('row').filter({ hasText: description }).first();
  await expect(row).toContainText(amount);
}

/** How many lines the text of an element takes. */
async function lineCount(text: Locator): Promise<number> {
  return text.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size;
  });
}

/** How many pixels of an element's text are cut off at its side. */
async function cutOffWidth(text: Locator): Promise<number> {
  return text.evaluate((element) => element.scrollWidth - element.clientWidth);
}

async function sendTransfer(page: Page, to: string, amount: number, description: string) {
  await page.getByRole('button', { name: 'Send Wire Transfer', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Send Wire Transfer' });
  await dialog.getByLabel('To account').click();
  await page.getByTitle(to, { exact: true }).click();
  await dialog.getByLabel('Description').fill(description);
  await dialog.getByLabel('Amount (£)').fill(String(amount));
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  return dialog;
}

test('the sign-in page lists the demo users and keeps /account private', async ({ page }) => {
  await page.goto('/account');
  await expect(page).toHaveURL('/');
  await expect(page.getByText('Mesa Verde online banking')).toBeVisible();
  for (const { email } of PERSONAS) {
    await expect(page.getByRole('listitem').filter({ hasText: email })).toBeVisible();
  }
  await page.getByRole('tab', { name: 'Open an account' }).click();
  for (const name of ['Full name', 'Email', 'Password']) {
    await expect(page.getByRole('textbox', { name })).toBeVisible();
  }
});

test('the sign-in page shows the whole demo password on a phone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/');
  const title = page.getByText(`Demo users (password: ${DEMO_PASSWORD})`);
  await expect(title).toBeVisible();
  expect(await cutOffWidth(title), 'cut-off width of the title').toBe(0);
});

test('Alice signs in with the form and, as owner, sees every owner action', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('listitem')
    .filter({ hasText: ALICE })
    .getByRole('button', { name: 'Use' })
    .click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByRole('banner')).toContainText(ALICE);

  await expect(page.getByTitle(`${ALICE} (owner)`, { exact: true })).toBeVisible();
  await expectActions(page, [
    'Send Wire Transfer',
    'Manage Account Users',
    'Review Wire Transfers',
  ]);
  await expectBalance(page, ALICE_ACCOUNT);
  await expectTransaction(page, 'Dinner', '-£120.00');
  await expectTransaction(page, 'Car repair', '-£1,500.00');
  await expectTransaction(page, 'Concert tickets', '+£80.00');
});

test("Alice's account page fits a phone", async ({ page, baseURL }) => {
  await page.setViewportSize(PHONE);
  await signIn(page, baseURL, ALICE);
  await openAccountPage(page, ALICE);
  const header = page.getByRole('banner');
  for (const text of ['MESA VERDE', 'Bank and Trust', ALICE]) {
    expect(await lineCount(header.getByText(text)), `lines of "${text}"`).toBe(1);
  }
  expect(await cutOffWidth(header.getByText(ALICE)), 'cut-off width of the email').toBe(0);

  const amount = page.getByRole('cell', { name: '-£1,500.00', exact: true });
  await expect(amount).toBeVisible();
  expect(await lineCount(amount), 'lines of the amount').toBe(1);

  await page.setViewportSize({ width: 320, height: 640 });
  const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(pageWidth, 'width of the page on a 320 pixel wide phone').toBe(320);
});

test("Bob, a beneficiary of Alice's account, sends a small transfer but cannot review", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, BOB);
  await openAccountPage(page, BOB);
  await expect(page.getByTitle(`${BOB} (owner)`, { exact: true })).toBeVisible();
  await expectActions(page, [
    'Send Wire Transfer',
    'Manage Account Users',
    'Review Wire Transfers',
  ]);
  await expectTransaction(page, 'Dinner', '+£120.00');

  await switchAccount(page, `${ALICE} (beneficiary)`);
  await expectActions(page, ['Send Wire Transfer', 'Manage Account Users']);
  await expectBalance(page, ALICE_ACCOUNT);
  await expectTransaction(page, 'Car repair', '-£1,500.00');

  const description = `Smoke test ${Date.now()}`;
  const dialog = await sendTransfer(page, BOB, 500, description);
  await expect(dialog.getByText('Transfer sent')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expectTransaction(page, description, '-£500.00');
});

test('switching back waits for fresh account permissions', async ({ page, baseURL }) => {
  await signIn(page, baseURL, BOB);
  await openAccountPage(page, BOB);
  const review = page.getByRole('button', { name: 'Review Wire Transfers' });
  await expect(review).toBeVisible();

  let release = () => {};
  const pending = new Promise<void>((resolve) => (release = resolve));
  const permissions = '**/account/api/frontend-permissions/**';
  await page.route(permissions, async (route) => {
    await pending;
    await route.continue();
  });
  try {
    for (const label of [`${ALICE} (beneficiary)`, `${BOB} (owner)`]) {
      const requested = page.waitForRequest(permissions);
      await switchAccount(page, label);
      await requested;
    }
    await expect(review).toHaveCount(0);
  } finally {
    release();
  }
  await expect(review).toBeVisible();
});

test('Permit Elements show Bob the users of the account he opens, until he logs out', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, BOB);
  await openAccountPage(page, BOB);
  const open = page.getByRole('button', { name: 'Manage Account Users', exact: true });
  const members = page.getByTitle('Account members').contentFrame();

  await open.click();
  await expect(members.getByText(BOB)).toBeVisible();
  await expect(members.getByText(CAROL)).toHaveCount(0);
  await page.getByRole('button', { name: 'Close' }).click();

  await switchAccount(page, `${ALICE} (beneficiary)`);
  await open.click();
  await expect(members.getByText(CAROL)).toBeVisible();

  // The Elements session outlives the page, so logging out has to end it after a reload too.
  await page.reload();
  // Without the wait, requests of the page that is still loading are refused after the logout.
  await expectBalance(page, accountKeyFor(BOB));
  await expectTransaction(page, 'Dinner', '+£120.00');
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL('/');
  expect(await page.context().cookies()).toEqual([]);
});

test("Carol, a member of Alice's account, sees its balance but not its transactions", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, CAROL);
  await openAccountPage(page, CAROL);
  await switchAccount(page, `${ALICE} (member)`);
  await expectActions(page, ['Request Access to Transactions']);
  await expectBalance(page, ALICE_ACCOUNT);
  await expect(page.getByText("Not allowed to see this account's transactions")).toBeVisible();

  const transactions = await page.request.get(`/account/api/transactions?tenant=${ALICE_ACCOUNT}`);
  expect(transactions.status(), 'Carol listing the transactions of Alice').toBe(403);
  const balance = await page.request.get(`/account/api/balance?tenant=${ALICE_ACCOUNT}`);
  expect(balance.status(), 'Carol reading the balance of Alice').toBe(200);
});

test('Dave, signed in from abroad, needs a one-time code for a large transfer', async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL, DAVE);
  await openAccountPage(page, DAVE);
  await expectActions(page, [
    'Send Wire Transfer',
    'Manage Account Users',
    'Review Wire Transfers',
  ]);
  await expectTransaction(page, 'Car repair', '+£1,500.00');
  await expectTransaction(page, 'Concert tickets', '-£80.00');

  const dialog = await sendTransfer(page, ALICE, 5000, 'Smoke test, large');
  await expect(dialog.getByText('This transfer needs a one-time code.')).toBeVisible();
  await expect(dialog.getByLabel('One-time code')).toBeVisible();
});
