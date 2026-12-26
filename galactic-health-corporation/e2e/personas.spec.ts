/**
 * Signs in as each demo member and checks that every page renders, shows what Permit allows that
 * member and hides the rest, with no browser console errors and no failed requests. The expected
 * 403s are asked for directly, outside the page. Nothing here writes: the same test runs against
 * the mock Permit in CI and against a real Permit environment. The last two tests make the
 * browser's permission checks fail.
 */
import { expect, type Page, test } from '@playwright/test';
import { DEMO_PASSWORD, type Persona, PERSONAS } from '@/lib/personas';

function persona(id: string): Persona {
  const found = PERSONAS.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`No persona "${id}" in src/lib/personas.ts`);
  return found;
}

const RICK = persona('rick');
const MORTY = persona('morty');
const BIRDPERSON = persona('birdperson');
const HOMER = persona('homer');

const SIGN_IN_PATH = '/api/auth/sign-in/email';

/**
 * Better Auth answers 429 to a 4th sign-in from one address until 10 seconds pass without one.
 * `signIn` waits and tries again then, so that answer is not a problem.
 */
function isRateLimitedSignIn(url: string, status: number): boolean {
  return status === 429 && new URL(url).pathname === SIGN_IN_PATH;
}

let problems: string[] = [];

test.beforeEach(({ page }) => {
  problems = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const url = message.location().url;
    if (url !== '' && isRateLimitedSignIn(url, 429) && message.text().includes('429')) return;
    problems.push(`console error: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('response', (response) => {
    const status = response.status();
    if (status >= 400 && !isRateLimitedSignIn(response.url(), status)) {
      problems.push(`${status} ${response.url()}`);
    }
  });
  page.on('requestfailed', (request) => {
    // Leaving a page aborts its pending fetches on purpose (AbortController).
    const error = request.failure()?.errorText;
    if (error !== 'net::ERR_ABORTED') problems.push(`failed request: ${request.url()} (${error})`);
  });
});

test.afterEach(() => {
  expect(problems, 'console errors and failed requests').toEqual([]);
});

function fullName(member: Persona): string {
  return `${member.firstName} ${member.lastName}`;
}

/**
 * Signs in through the sign-in page's demo list and waits for the dashboard, including the
 * pilot-group answers the page loads from `POST /api/permissions?user=`.
 */
async function signIn(page: Page, member: Persona): Promise<void> {
  await page.goto('/sign-in');
  await page.getByRole('button', { name: member.email }).click();
  await expect(page.getByLabel('Password')).toHaveValue(DEMO_PASSWORD);
  const pilotGroups = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/permissions' && response.url().includes('user='),
  );
  for (;;) {
    const answer = page.waitForResponse(
      (response) => new URL(response.url()).pathname === SIGN_IN_PATH,
    );
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const response = await answer;
    if (!isRateLimitedSignIn(response.url(), response.status())) break;
    const seconds = Number(response.headers()['x-retry-after'] ?? '10');
    await page.waitForTimeout(seconds * 1000 + 500);
  }
  await expect(page).toHaveURL(/\/plan$/);
  await pilotGroups;
}

/** Waits until the dashboard has loaded, with its pilot-group cards and plan selector. */
async function dashboardLoaded(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'User Profile' })).toBeVisible();
  await page.waitForLoadState('networkidle');
}

function card(page: Page, title: string) {
  return page.getByRole('heading', { name: title, exact: true });
}

async function expectCards(page: Page, cards: Record<string, boolean>): Promise<void> {
  for (const [title, shown] of Object.entries(cards)) {
    await (shown
      ? expect(card(page, title), `${title} card`).toBeVisible()
      : expect(card(page, title), `${title} card`).toHaveCount(0));
  }
}

const ALL_CARDS_HIDDEN = {
  'Personal Benefits': false,
  'Alternative Medicine Recommendations': false,
  'User Profile': false,
  'Health Information': false,
  'Health Plan': false,
};

/** For a test that makes `/api/permissions` fail: that is logged, and nothing else went wrong. */
function expectOnlyPermissionProblems(): void {
  expect(problems.filter((problem) => !/permission|dashboard|status of 503/.test(problem))).toEqual(
    [],
  );
  problems = [];
}

/** The selector of whose dashboard to show, there only when someone made this member a caregiver. */
function planSelector(page: Page) {
  return page.getByRole('combobox');
}

async function openDelegateWizardPersonStep(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Delegate Permissions' }).click();
  await expect(page.getByRole('heading', { name: 'Share access to your plan' })).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await page
    .getByRole('radio', { name: 'Share both your account access and your health data' })
    .check();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(
    page.getByRole('heading', { name: 'Who do you want to have this access?' }),
  ).toBeVisible();
}

test('signed out: the member pages send visitors to the sign-in page', async ({ page }) => {
  await page.goto('/plan');
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  for (const member of PERSONAS) {
    await expect(page.getByRole('button', { name: new RegExp(fullName(member)) })).toBeVisible();
  }
  const response = await page.request.get('/api/account/profile');
  expect(response.status()).toBe(401);
});

test('Rick: Benefits pilot group, his groups and his caregiver', async ({ page }) => {
  await signIn(page, RICK);
  await expect(page.getByRole('heading', { name: `Welcome, ${fullName(RICK)}` })).toBeVisible();
  await dashboardLoaded(page);
  await expectCards(page, {
    'Personal Benefits': true,
    'Alternative Medicine Recommendations': false,
    'User Profile': true,
    'Health Information': true,
    'Health Plan': true,
  });
  await expect(page.getByText(RICK.email)).toBeVisible();
  // Nobody made Rick a caregiver, so there is no other dashboard to pick.
  await expect(planSelector(page)).toHaveCount(0);

  await page.getByRole('link', { name: 'Control Access' }).click();
  await expect(page.getByRole('heading', { name: 'Control Access' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete Smith Family' })).toBeVisible();
  await page.getByRole('button', { name: 'Ricks Org', exact: true }).click();
  await expect(page.getByText(BIRDPERSON.email)).toBeVisible();
  await expect(
    page.getByRole('button', { name: `Remove ${BIRDPERSON.firstName} from Ricks Org` }),
  ).toBeVisible();
  const morty = page.getByRole('row', { name: new RegExp(fullName(MORTY)) });
  await expect(morty).toContainText('Account and health data');
  await expect(morty.getByRole('button', { name: 'Revoke Permissions' })).toBeEnabled();

  await openDelegateWizardPersonStep(page);
  await page.getByRole('combobox', { name: 'Person' }).click();
  // The members of Rick's groups, in the order Permit lists them.
  await expect(page.getByRole('option')).toHaveCount(2);
  await expect(page.getByRole('option', { name: fullName(MORTY) })).toBeVisible();
  await page.getByRole('option', { name: fullName(BIRDPERSON) }).click();
  await expect(page.getByText('Provide or confirm their personal information')).toBeVisible();
});

test("Morty: Rick's caregiver opens Rick's dashboard", async ({ page }) => {
  await signIn(page, MORTY);
  await dashboardLoaded(page);
  await expectCards(page, {
    'Personal Benefits': false,
    'Alternative Medicine Recommendations': false,
    'User Profile': true,
  });

  await planSelector(page).click();
  await page.getByRole('option', { name: fullName(RICK) }).click();
  await expect(
    page.getByRole('heading', { name: `Viewing ${fullName(RICK)}'s Dashboard as a Caregiver` }),
  ).toBeVisible();
  await expect(page.getByText(RICK.email)).toBeVisible();
  await dashboardLoaded(page);
  await expectCards(page, {
    'Personal Benefits': false,
    'Alternative Medicine Recommendations': false,
    'User Profile': true,
    'Health Information': true,
    'Health Plan': true,
  });

  await page.getByRole('link', { name: 'Control Access' }).click();
  await expect(page.getByText('No caregivers found.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Delete / })).toHaveCount(0);
});

test("Bird Person: Alternative Medicine pilot group, Rick's profile only", async ({ page }) => {
  await signIn(page, BIRDPERSON);
  await dashboardLoaded(page);
  await expectCards(page, {
    'Personal Benefits': false,
    'Alternative Medicine Recommendations': true,
    'User Profile': true,
    'Health Information': true,
    'Health Plan': true,
  });
  await expect(planSelector(page)).toHaveCount(0);

  // A fellow member of Ricks Org may read Rick's profile, but nothing else of his.
  const profile = await page.request.get(`/api/account/profile/${RICK.id}`);
  expect(profile.status()).toBe(200);
  expect(await profile.json()).toMatchObject({ email: RICK.email });
  for (const route of ['dashboard/health-plan', 'dashboard/medical-records']) {
    const response = await page.request.get(`/api/account/${route}/${RICK.id}`);
    expect(response.status(), route).toBe(403);
  }
});

test('Homer: no group, no pilot group, only his own data', async ({ page }) => {
  await signIn(page, HOMER);
  await expect(page.getByRole('heading', { name: `Welcome, ${fullName(HOMER)}` })).toBeVisible();
  await dashboardLoaded(page);
  await expectCards(page, {
    'Personal Benefits': false,
    'Alternative Medicine Recommendations': false,
    'User Profile': true,
    'Health Information': true,
    'Health Plan': true,
  });
  await expect(planSelector(page)).toHaveCount(0);
  const response = await page.request.get(`/api/account/profile/${RICK.id}`);
  expect(response.status()).toBe(403);

  await page.getByRole('link', { name: 'Control Access' }).click();
  await expect(page.getByText('No caregivers found.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Member Group' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Delete / })).toHaveCount(0);

  await openDelegateWizardPersonStep(page);
  await expect(page.getByText('No members found.')).toBeVisible();
});

const PERMISSIONS_PATH = '/api/permissions';
const PDP_DOWN = 'The Permit PDP is not reachable. Is its container running?';

test('failed permission checks: nothing of the dashboard shows, and the page says why', async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname === PERMISSIONS_PATH,
    (route) => route.fulfill({ status: 503, json: { error: PDP_DOWN } }),
  );
  await signIn(page, RICK);
  await expect(page.getByText(`Could not load this dashboard: ${PDP_DOWN}`)).toBeVisible();
  await expect(page.getByRole('heading', { name: `Welcome, ${fullName(RICK)}` })).toBeVisible();
  await expectCards(page, ALL_CARDS_HIDDEN);
  expectOnlyPermissionProblems();
});

test('failed pilot-group check: its cards stay hidden, and the page says why', async ({ page }) => {
  // Only the UI Permissions SDK adds `?user=`; the dashboard's own check still gets its answer.
  await page.route(
    (url) => url.pathname === PERMISSIONS_PATH && url.searchParams.has('user'),
    (route) => route.fulfill({ status: 503, json: { error: PDP_DOWN } }),
  );
  await signIn(page, RICK);
  await expect(page.getByText(/^Could not check your pilot groups: .*503/)).toBeVisible();
  await expectCards(page, {
    'Personal Benefits': false,
    'Alternative Medicine Recommendations': false,
    'User Profile': true,
    'Health Information': true,
    'Health Plan': true,
  });
  expectOnlyPermissionProblems();
});
