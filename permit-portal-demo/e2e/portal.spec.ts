// Visual smoke test of the portal and the presenter console. Every persona's pages render, and the
// controls Permit gates show, hide or deny as the demo's policy says. The decisions come from
// e2e/fake-permit.ts (see the README's Tests section).
import { expect, type Locator, type Page, test } from '@playwright/test';
import { urls } from '#e2e/urls';

/** Problems one page had: console errors, failed requests and answers the test did not expect. */
let problems: string[] = [];
/** `status path` answers a test expects, such as the 404 for an organization not created yet. */
let expectedAnswers: Set<string> = new Set();

function watch(page: Page): void {
  page.on('console', (message) => {
    // A failed request also logs "Failed to load resource"; the response listener judges those.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
      problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('requestfailed', (request) => {
    // A page closed by the test cancels its polls; that is not a failure.
    if (request.failure()?.errorText !== 'net::ERR_ABORTED')
      problems.push(`request failed: ${request.url()} ${request.failure()?.errorText}`);
  });
  page.on('response', (response) => {
    if (response.status() < 400) return;
    const answer = `${response.status()} ${new URL(response.url()).pathname}`;
    if (!expectedAnswers.has(answer)) problems.push(`unexpected answer: ${answer}`);
  });
}

test.beforeEach(async ({ page }) => {
  problems = [];
  expectedAnswers = new Set();
  watch(page);
  await fetch(`${urls.fakePermit}/__fake/unmatched`, { method: 'DELETE' });
});

test.afterEach(async () => {
  const res = await fetch(`${urls.fakePermit}/__fake/unmatched`);
  const { unmatched } = (await res.json()) as { unmatched: string[] };
  expect(
    unmatched,
    'fake-permit had no recorded answer for these: re-record e2e/fixtures/permit.json (README, Tests)',
  ).toEqual([]);
  expect(problems, 'console errors and failed requests').toEqual([]);
});

/** Opens the portal as `persona`, the way the persona menu leaves it in the browser. */
async function openAs(page: Page, persona: string, firstName: string): Promise<void> {
  await page.addInitScript((key) => localStorage.setItem('persona', key), persona);
  await page.goto(urls.portal);
  await expect(
    page.getByText(`The portal shows only what Permit allows ${firstName} to see.`),
  ).toBeVisible();
}

async function openTab(page: Page, name: string): Promise<void> {
  await page.getByRole('tab', { name, exact: true }).click();
  await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
}

/** Each chip in `list` shows the decision given for its action. */
async function expectDecisions(list: Locator, decisions: Record<string, boolean>): Promise<void> {
  for (const [action, allow] of Object.entries(decisions)) {
    await expect(
      list.getByRole('listitem').filter({ has: list.page().getByText(action, { exact: true }) }),
    ).toHaveText(new RegExp(`${allow ? 'ALLOW' : 'DENY'}$`));
  }
}

test.describe('portal', () => {
  test('Frodo, account admin on EAN-1001: shipments, a shipment, team access', async ({ page }) => {
    await openAs(page, 'frodo', 'Frodo');
    await expect(page.getByRole('tab')).toHaveText(['Shipments', 'Team access', 'Evidence']);
    await expect(
      page.getByRole('main').getByText('Permit allows you to view 2 of 2 shipments.'),
    ).toBeVisible();
    await expect(page.getByRole('main').getByText('SHP-77001', { exact: true })).toBeVisible();
    await expect(page.getByRole('main').getByText('SHP-77002', { exact: true })).toBeVisible();
    const panel = page.getByRole('complementary', { name: 'Permit decisions' });
    await expect(panel.getByRole('heading', { name: 'Where Frodo can go' })).toBeVisible();

    await page
      .getByRole('main')
      .getByRole('button', { name: /^SHP-77001/ })
      .click();
    await expectDecisions(page.getByRole('list', { name: 'Permit decisions for this shipment' }), {
      view: true,
      upload_docs: false,
      invite_collaborator: true,
      approve_collaborator: true,
      revoke_collaborator: true,
      request_renewal: false,
    });
    // invite_collaborator is allowed, so the invitation form shows.
    await expect(page.getByRole('form', { name: 'Invite a collaborator' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to shipments' }).click();

    await openTab(page, 'Team access');
    await expect(page.getByRole('main').getByText('3 people')).toBeVisible();
    await page.getByRole('main').getByRole('button', { name: 'Meriadoc Brandybuck' }).click();
    const roles = page.getByRole('list', { name: 'Roles for Meriadoc Brandybuck' });
    // Permit lets Frodo grant only inside EAN-1001.
    await expect(roles).toContainText('CA-1001-A');
    await expect(roles).toContainText('LOC-BAGEND');
    await expect(roles).not.toContainText('CA-1002-A');
    await expect(roles).not.toContainText('LOC-MICHEL');
    await expect(roles).not.toContainText('EAN-1002');

    await openTab(page, 'Evidence');
    await expect(
      page.getByRole('main').getByText('The request record the portal keeps for the demo.'),
    ).toBeVisible();
  });

  test('Sam, organization admin: approvals, team access, integrations', async ({ page }) => {
    await openAs(page, 'sam', 'Samwise');
    await expect(page.getByRole('tab')).toHaveText([
      'Approvals',
      'Team access',
      'Integrations',
      'Evidence',
    ]);
    await expect(
      page.getByRole('main').getByText('Nothing is waiting for your approval.'),
    ).toBeVisible();

    await openTab(page, 'Team access');
    await page.getByRole('main').getByRole('button', { name: 'Meriadoc Brandybuck' }).click();
    const roles = page.getByRole('list', { name: 'Roles for Meriadoc Brandybuck' });
    // Sam may grant across the whole organization.
    for (const resource of ['EAN-1001', 'EAN-1002', 'CA-1002-A', 'LOC-MICHEL'])
      await expect(roles).toContainText(resource);

    await openTab(page, 'Integrations');
    await expect(page.getByRole('heading', { name: 'Integrations', level: 1 })).toBeVisible();
  });

  test('Merry, shipping coordinator: what I can do', async ({ page }) => {
    await openAs(page, 'merry', 'Meriadoc');
    await expect(page.getByRole('tab')).toHaveText(['What I can do', 'Evidence']);
    await expect(
      page.getByRole('main').getByText("You can't act on any account yet."),
    ).toBeVisible();
  });

  test('Pippin, developer: register an integration', async ({ page }) => {
    await openAs(page, 'pippin', 'Peregrin');
    await expect(page.getByRole('heading', { name: 'Register an integration' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Register integration' })).toBeEnabled();
  });

  test('Aragorn, outside broker: nothing shared, every check denied', async ({ page }) => {
    await openAs(page, 'aragorn', 'Aragorn');
    await expect(page.getByRole('main').getByText('Shipment details are hidden')).toBeVisible();
    await expect(
      page.getByRole('main').getByText('Nothing has been shared with you yet.'),
    ).toBeVisible();
    await expectDecisions(page.getByRole('list', { name: 'Live Permit checks' }), {
      'view shipment:SHP-77001': false,
      'view shipment:SHP-77002': false,
      'view_profile organization:shire-freight': false,
    });
  });

  test('Éowyn, new customer user: create an organization', async ({ page }) => {
    // Riders of Rohan does not exist until Éowyn creates it.
    expectedAnswers.add('404 /api/s1/organizations/riders-of-rohan');
    await openAs(page, 'eowyn', 'Éowyn');
    await expect(page.getByRole('heading', { name: 'Create your organization' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create organization' })).toBeVisible();
  });

  test('Éomer, colleague: empty inbox', async ({ page }) => {
    expectedAnswers.add('404 /api/s1/organizations/riders-of-rohan');
    await openAs(page, 'eomer', 'Éomer');
    await expect(
      page.getByRole('main').getByText('No invitations are waiting for you.'),
    ).toBeVisible();
  });

  test('Gandalf, onboarding reviewer: Gríma waits for review', async ({ page }) => {
    await openAs(page, 'gandalf', 'Gandalf');
    await expect(page.getByRole('main').getByText('1 waiting')).toBeVisible();
    await expect(
      page.getByRole('main').getByText('First admin for a new organization'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
  });

  test('Gríma, registrant: only the own request is allowed', async ({ page }) => {
    await openAs(page, 'grima', 'Gríma');
    await expect(page.getByRole('heading', { name: 'Riders of Rohan LLC' })).toBeVisible();
    await expect(
      page.getByRole('main').getByText('Great Eagle is reviewing your registration'),
    ).toBeVisible();
    await expectDecisions(
      page.getByRole('list', { name: 'Permit decisions for this organization' }),
      {
        view_own_request: true,
        view_profile: false,
        manage_members: false,
        invite: false,
        transfer_admin: false,
        request_ean_association: false,
      },
    );
  });

  test('the persona menu switches persona', async ({ page }) => {
    await openAs(page, 'frodo', 'Frodo');
    await page.getByRole('button', { name: 'Persona' }).click();
    await page.getByRole('menuitem', { name: /^G Gandalf/ }).click();
    await expect(
      page.getByRole('main').getByText('The portal shows only what Permit allows Gandalf to see.'),
    ).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Reviews' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });
});

test.describe('Great Eagle systems console', () => {
  test('console: trust service, organizations and account master', async ({ page }) => {
    await page.goto(urls.systems);
    await expect(page.getByRole('heading', { name: 'Trust service' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Organizations' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Account master' })).toBeVisible();
    await expect(page.getByText('Gríma Wormtongue')).toBeVisible();
    await expect(page.getByText('EAN-SANDBOX')).toBeVisible();
  });

  test('S2 and S5 pages render', async ({ page }) => {
    await page.goto(`${urls.systems}/s2`);
    await expect(page.getByRole('heading', { name: 'Send a grant as Frodo' })).toBeVisible();
    await page.goto(`${urls.systems}/s5`);
    await expect(
      page.getByRole('heading', { name: 'S5, an integration acting for a customer' }),
    ).toBeVisible();
  });

  test('S8: the legacy app and Permit disagree on Fredegar', async ({ page }) => {
    await page.goto(`${urls.systems}/s8`);
    await expect(page.getByRole('heading', { name: 'Legacy billing app' })).toBeVisible();
    await expect(
      page.getByText('Depot clerk; admin flag from an old helpdesk ticket'),
    ).toBeVisible();

    // Fredegar's legacy admin flag allows him; Permit, which gives a depot clerk no billing
    // role, denies.
    await page.locator('#try-user').selectOption('fatty');
    await page.locator('#try-account').selectOption('CA-1001-A');
    await page.getByRole('button', { name: 'Send request' }).click();
    const recent = page.locator('#recent tr').first();
    await expect(recent).toContainText('Fredegar Bolger');
    await expect(recent.locator('.verdict')).toHaveText(['allow', 'deny', 'allow']);

    // The console keeps its count in memory, so a repeated run starts above zero.
    await expect(page.locator('#validations')).toHaveText(/^\d+$/);
    const validations = Number(await page.locator('#validations').textContent());
    await page.getByRole('button', { name: 'Validate mapping' }).click();
    await expect(page.locator('#validations')).toHaveText(String(validations + 1));
  });
});
