import { expect, type Page, test } from '@playwright/test';

type Cell = 'Allow' | 'Deny';
/** The read, create, update and delete cells of one row. */
type Cells = readonly [read: Cell, create: Cell, update: Cell, del: Cell];
type Row = readonly [resourceSet: string, ...Cells];

const ALL: Cells = ['Allow', 'Allow', 'Allow', 'Allow'];
const READ: Cells = ['Allow', 'Deny', 'Deny', 'Deny'];
const NONE: Cells = ['Deny', 'Deny', 'Deny', 'Deny'];

const row = (resourceSet: string, cells: Cells): Row => [resourceSet, ...cells];

interface Caller {
  label: string;
  botType: string;
  userSet: string;
  /** The decisions table, row by row: Public, Shared, Private and Blocked Item. */
  table: Record<string, Row>;
  /** What /api/items lists for this caller. */
  readable: readonly string[];
}

/** The README's policy, from each caller's side. */
const CALLERS = {
  human: {
    label: 'Human',
    botType: 'LIKELY_NOT_A_BOT',
    userSet: 'Human_Users',
    table: {
      'Public Item': row('Public_Items', ALL),
      'Shared Item': row('Shared_Items', READ),
      'Private Item': row('Private_Items', ALL),
      'Blocked Item': row('Blocked_Items', NONE),
    },
    readable: ['Public Item', 'Shared Item', 'Private Item'],
  },
  'trusted-bot': {
    label: 'Trusted bot',
    botType: 'AUTOMATED',
    userSet: 'Trusted_Bots',
    table: {
      'Public Item': row('Public_Items', READ),
      'Shared Item': row('Shared_Items', READ),
      'Private Item': row('Private_Items', READ),
      'Blocked Item': row('Blocked_Items', NONE),
    },
    readable: ['Public Item', 'Shared Item', 'Private Item'],
  },
  'untrusted-bot': {
    label: 'Untrusted bot',
    botType: 'LIKELY_AUTOMATED',
    userSet: 'Untrusted_Bots',
    table: {
      'Public Item': row('Public_Items', READ),
      'Shared Item': row('Shared_Items', READ),
      'Private Item': row('Private_Items', NONE),
      'Blocked Item': row('Blocked_Items', NONE),
    },
    readable: ['Public Item', 'Shared Item'],
  },
  'evil-bot': {
    label: 'Evil bot',
    botType: 'NOT_ANALYZED',
    userSet: 'Evil_Bots',
    table: {
      'Public Item': row('Public_Items', NONE),
      'Shared Item': row('Shared_Items', NONE),
      'Private Item': row('Private_Items', NONE),
      'Blocked Item': row('Blocked_Items', NONE),
    },
    readable: [],
  },
} as const satisfies Record<string, Caller>;

/** The User-Agent each caller sends to /api/items. An empty one counts as none. */
const API_USER_AGENTS: Record<keyof typeof CALLERS, string> = {
  human:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ' +
    'Chrome/142.0.0.0 Safari/537.36',
  'trusted-bot': 'curl/8.11.1',
  'untrusted-bot': 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/142.0.0.0 Safari/537.36',
  'evil-bot': '',
};

/** Fails the test on any console error, uncaught exception, failed request or error response. */
function watchForErrors(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('requestfailed', (req) => problems.push(`request failed: ${req.url()}`));
  page.on('response', (res) => {
    if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });
  return problems;
}

/** The page's section under this heading. */
function section(page: Page, heading: string) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: heading }) });
}

async function expectCaller(page: Page, caller: Caller): Promise<void> {
  const callerSection = section(page, 'The caller');
  await expect(callerSection.getByRole('definition')).toContainText([
    caller.botType,
    caller.userSet,
    'User-Agent check',
  ]);

  const table = section(page, "Permit's decisions").getByRole('table');
  await expect(table.getByRole('columnheader')).toHaveText([
    'Item',
    'Resource set',
    'read',
    'create',
    'update',
    'delete',
  ]);
  await expect(table.getByRole('rowheader')).toHaveText(Object.keys(caller.table));
  for (const [item, cells] of Object.entries(caller.table)) {
    const tableRow = table.getByRole('row').filter({
      has: page.getByRole('rowheader', { name: item, exact: true }),
    });
    await expect(tableRow.getByRole('cell'), `${caller.label}: ${item}`).toHaveText([...cells]);
  }
}

for (const [key, caller] of Object.entries(CALLERS)) {
  test(`the page sent as ${caller.label} shows its decisions`, async ({ page }) => {
    const problems = watchForErrors(page);
    const response = await page.goto(`/?as=${key}`);
    expect(response?.status()).toBe(200);

    await expect(page).toHaveTitle('Fine-grained bot protection');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fine-grained bot protection');
    const nav = page.getByRole('navigation', { name: 'Send the request as' });
    await expect(nav.getByRole('link')).toHaveCount(5);
    await expect(nav.locator('[aria-current="page"]')).toContainText(caller.label);
    await expectCaller(page, caller);

    expect(problems).toEqual([]);
  });

  test(`/api/items lists what ${caller.label} may read`, async ({ request }) => {
    const response = await request.get('/api/items', {
      headers: { 'User-Agent': API_USER_AGENTS[key as keyof typeof CALLERS] },
    });
    expect(response.status()).toBe(200);
    const body = (await response.json()) as {
      caller: { botType: string; userSet: string };
      items: { name: string }[];
    };
    expect(body.caller).toMatchObject({ botType: caller.botType, userSet: caller.userSet });
    expect(body.items.map((item) => item.name)).toEqual(caller.readable);
  });
}

test('the persona links switch the caller', async ({ page }) => {
  const problems = watchForErrors(page);
  await page.goto('/?as=human');
  const nav = page.getByRole('navigation', { name: 'Send the request as' });

  await nav.getByRole('link', { name: /^Evil bot/ }).click();
  await expect(page).toHaveURL(/\?as=evil-bot$/);
  await expectCaller(page, CALLERS['evil-bot']);

  await nav.getByRole('link', { name: /^Trusted bot/ }).click();
  await expect(page).toHaveURL(/\?as=trusted-bot$/);
  await expectCaller(page, CALLERS['trusted-bot']);

  expect(problems).toEqual([]);
});

test.describe("the page sent with the browser's own User-Agent", () => {
  // Playwright's headless Chromium no longer says HeadlessChrome in its User-Agent, so the test
  // sets one that does.
  const userAgent = API_USER_AGENTS['untrusted-bot'];
  test.use({ userAgent });

  test('classifies the browser by it', async ({ page }) => {
    const problems = watchForErrors(page);
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Send the request as' });
    await expect(nav.locator('[aria-current="page"]')).toContainText('Your browser');
    await expect(section(page, 'The caller')).toContainText(userAgent);
    await expectCaller(page, CALLERS['untrusted-bot']);
    expect(problems).toEqual([]);
  });
});

test('an unknown persona is a 400 that names the valid ones', async ({ page }) => {
  const response = await page.goto('/?as=nobody');
  expect(response?.status()).toBe(400);
  await expect(page.locator('body')).toHaveText(
    'Unknown persona. Use one of: human, trusted-bot, untrusted-bot, evil-bot.',
  );
});
