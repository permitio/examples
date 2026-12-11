import { expect, type Locator, type Page, test as base } from '@playwright/test';

/** The page data a hash route loads, as app.js asks for it: "#/truck/x" -> "/api/trucks/x". */
function pageApi(hash: string): string {
  const [, page = '', key = ''] = /^#\/(\w+)?\/?([\w-]+)?/.exec(hash) ?? [];
  if (page === 'truck') return `/api/trucks/${key}`;
  if (page === 'site') return `/api/sites/${key}`;
  if (['people', 'access', 'organizations'].includes(page)) return `/api/${page}`;
  return '/api/fleet';
}

/** Fleet Ops in the browser, signed in as one person acting for one organization. */
class FleetOps {
  readonly page: Page;
  user = '';
  org = '';

  constructor(page: Page) {
    this.page = page;
  }

  /** Waits for the page data the app loads for this person and organization. */
  private pageLoaded(apiPath: string): Promise<unknown> {
    return this.page.waitForResponse((res) => {
      const url = new URL(res.url());
      return (
        url.pathname === apiPath &&
        url.searchParams.get('user') === this.user &&
        url.searchParams.get('org') === this.org
      );
    });
  }

  /** Signs in with the top bar's menus, as a presenter does. */
  async signIn(user: string, org: string): Promise<void> {
    if (!this.user) {
      await this.page.goto('/');
      await expect(this.page.locator('#user option')).toHaveCount(13);
    }
    this.user = user;
    const signedIn = this.page.waitForResponse((res) =>
      res.url().includes(`/api/orgs?user=${user}`),
    );
    await this.page.selectOption('#user', user);
    await signedIn;
    if ((await this.page.inputValue('#org')) !== org) {
      this.org = org;
      const loaded = this.pageLoaded(pageApi(new URL(this.page.url()).hash));
      await this.page.selectOption('#org', org);
      await loaded;
    }
    this.org = org;
    await expect(this.page.locator('#org')).toHaveValue(org);
  }

  /** Opens a page by its hash route, e.g. "#/truck/acme-hou-01", and waits for its data. */
  async open(hash: string): Promise<void> {
    const loaded = this.pageLoaded(pageApi(hash));
    if (new URL(this.page.url()).hash === hash) await this.page.reload();
    else await this.page.evaluate((h) => (location.hash = h), hash);
    await loaded;
  }

  get main(): Locator {
    return this.page.locator('#page');
  }

  heading(name: string): Locator {
    return this.main.getByRole('heading', { level: 1, name, exact: true });
  }

  button(name: string): Locator {
    return this.main.getByRole('button', { name, exact: true });
  }

  /** The truck names in the fleet or site table, in page order. */
  trucks(): Locator {
    return this.main.locator('table.fleet tbody tr td:first-child a');
  }

  /** The PDP checks panel's newest entry for this purpose. */
  logEntry(purpose: string): Locator {
    return this.page.locator('#log .entry').filter({ hasText: purpose }).first();
  }

  async expectTruckActions(allowed: string[]): Promise<void> {
    for (const name of ['Dispatch', 'Log basic service', 'Run advanced service', 'Decommission']) {
      await expect(this.button(name), `${this.user}: ${name}`).toHaveCount(
        allowed.includes(name) ? 1 : 0,
      );
    }
  }

  async expectDenied(name: string): Promise<void> {
    await expect(this.heading(`You don't have access to ${name}`)).toBeVisible();
    await expect(this.logEntry(`Open ${name}`)).toContainText('DENY');
  }
}

/**
 * Every test fails on a console error, an uncaught exception, a failed request or an error
 * response. The app has no expected 403s: a denial is a 200 that the page shows.
 */
const test = base.extend<{ app: FleetOps }>({
  app: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console error: ${msg.text()}`);
    });
    page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
    page.on('requestfailed', (req) => problems.push(`request failed: ${req.url()}`));
    page.on('response', (res) => {
      if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${res.url()}`);
    });
    // The page's web font comes from Google; the test doesn't depend on the network for it.
    await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
      route.fulfill({ status: 200, contentType: 'text/css', body: '' }),
    );
    await use(new FleetOps(page));
    expect(problems, 'console errors and failed requests').toEqual([]);
  },
});

test('the PDP panel reports the PDP and the custom rules', async ({ app }) => {
  await app.signIn('rachel', 'acme');
  await expect(app.page.locator('#status')).toContainText('Local PDP connected');
  await expect(app.page.locator('#status')).toContainText('Custom rules loaded');
  await expect(app.page.locator('#user option')).toHaveCount(13);
});

test('Rachel, region manager: derived access to the region, site admin rights', async ({ app }) => {
  await app.signIn('rachel', 'acme');
  await app.open('#/');
  await expect(app.heading('Fleet')).toBeVisible();
  await expect(app.trucks()).toHaveText([
    'Truck DAL-01',
    'Truck DAL-02',
    'Truck DAL-03',
    'Truck DAL-04',
    'Truck HOU-01',
  ]);

  await app.open('#/truck/acme-hou-01');
  await expect(app.heading('Truck HOU-01')).toBeVisible();
  await expect(app.logEntry('Open Truck HOU-01')).toContainText('ALLOW');
  await app.expectTruckActions(['Decommission']);
  await expect(app.main.getByRole('heading', { name: 'Details' })).toBeVisible();
  await expect(app.button('Move to this site')).toBeVisible();
  await expect(app.button('Transfer to this organization')).toHaveCount(0);

  await app.open('#/organizations');
  await expect(app.main).toContainText('Only the platform staff manage organizations');
});

test('Sam, site manager: stops at his site; scoped delegation; team supervisor', async ({
  app,
}) => {
  await app.signIn('sam', 'acme');
  await app.open('#/truck/acme-hou-01');
  await app.expectDenied('Truck HOU-01');

  await app.open('#/truck/acme-dal-01');
  await expect(app.heading('Truck DAL-01')).toBeVisible();
  await app.expectTruckActions(['Decommission']);

  await app.open('#/people');
  await expect(app.heading('People')).toBeVisible();
  const ivy = app.main.locator('li.person').filter({ hasText: 'Ivy Walker' });
  const quinn = app.main.locator('li.person').filter({ hasText: 'Quinn Ellis' });
  await expect(ivy).toContainText('Logged basic service on Truck DAL-01');
  await expect(quinn).toContainText("Only the team's supervisor can see this.");
  await expect(quinn).not.toContainText('Dispatched Truck HOU-01');

  // Scoped admin delegation: a site manager may not give roles on a sibling site.
  await app.main.getByLabel('Person').selectOption({ label: 'Ivy Walker' });
  await app.main.getByLabel('Role').selectOption('operator');
  await app.main.getByLabel('Site').selectOption({ label: 'Houston terminal' });
  const reloaded = app.page.waitForResponse((res) => res.url().includes('/api/people?'));
  await app.button('Give role').click();
  await reloaded;
  await expect(app.main.locator('.flash.error')).toContainText('The PDP denied this.');
  await expect(app.logEntry('Ivy Walker the operator role at Houston terminal')).toContainText(
    'DENY',
  );
});

test('Ivy, technician with tier 1: basic service only, nothing on a decommissioned truck', async ({
  app,
}) => {
  await app.signIn('ivy', 'acme');
  await app.open('#/truck/acme-dal-01');
  await expect(app.heading('Truck DAL-01')).toBeVisible();
  await app.expectTruckActions(['Log basic service']);
  await expect(app.main.getByRole('heading', { name: 'Details' })).toHaveCount(0);

  await app.open('#/truck/acme-dal-03');
  await expect(app.heading('Truck DAL-03')).toBeVisible();
  await expect(app.main).toContainText('Your roles allow nothing else here.');
  await app.expectTruckActions([]);

  await app.open('#/people');
  await expect(app.main).toContainText("You don't have access to the people of Acme Freight");
});

test('Quinn, org-level operator on region South: attribute sets, owner vs. operator', async ({
  app,
}) => {
  await app.signIn('quinn', 'acme');
  await app.open('#/');
  // Decommissioned DAL-03 stays visible: the lifecycle rule still allows view.
  await expect(app.trucks()).toHaveText([
    'Truck DAL-01',
    'Truck DAL-02',
    'Truck DAL-03',
    'Truck DAL-04',
    'Truck HOU-01',
  ]);

  await app.open('#/truck/acme-hou-01');
  await expect(app.heading('Truck HOU-01')).toBeVisible();
  await app.expectTruckActions(['Dispatch']);

  // Operated by Lone Star: Acme's operator gets no operational actions on it.
  await app.open('#/truck/acme-dal-04');
  await expect(app.heading('Truck DAL-04')).toBeVisible();
  await app.expectTruckActions([]);

  // The attribute rule would match Lone Star's truck in region South; tenant isolation stops it.
  await app.open('#/truck/lonestar-ftw-01');
  await app.expectDenied('Truck FTW-01');
});

test('Riley, org-level viewer on Acct1: the Acct1 trucks, not DAL-02', async ({ app }) => {
  await app.signIn('riley', 'acme');
  await app.open('#/');
  await expect(app.trucks()).toHaveText([
    'Truck DAL-01',
    'Truck DAL-03',
    'Truck DAL-04',
    'Truck HOU-01',
    'Truck PHX-01',
  ]);
  await app.open('#/truck/acme-dal-02');
  await app.expectDenied('Truck DAL-02');
});

test('Lena, Lone Star admin: operates Acme-owned DAL-04 but may not decommission it', async ({
  app,
}) => {
  await app.signIn('lena', 'lonestar');
  await app.open('#/');
  await expect(app.trucks()).toHaveText(['Truck DAL-04', 'Truck FTW-01']);
  await expect(app.main.locator('tr', { hasText: 'Truck DAL-04' })).toContainText(
    'Operated by Lone Star Logistics',
  );

  await app.open('#/truck/acme-dal-04');
  await expect(app.heading('Truck DAL-04')).toBeVisible();
  await app.expectTruckActions(['Dispatch']);
});

test('Skyler, broker: one shared truck from each organization, view only', async ({ app }) => {
  await app.signIn('skyler', '*');
  await app.open('#/');
  await expect(app.trucks()).toHaveText(['Truck HOU-01', 'Truck FTW-01', 'Truck ATL-01']);

  const opened = app.page.waitForResponse((res) => res.url().includes('/api/trucks/acme-hou-01?'));
  await app.trucks().filter({ hasText: 'Truck HOU-01' }).click();
  await opened;
  await expect(app.heading('Truck HOU-01')).toBeVisible();
  await expect(app.page.locator('#org')).toHaveValue('acme');
  await expect(app.main).toContainText('Your roles allow nothing else here.');
  await app.expectTruckActions([]);
});

test('Avery and Jamie: nested organizations', async ({ app }) => {
  await app.signIn('avery', 'summit');
  await app.open('#/');
  await expect(app.trucks()).toHaveText(['Truck ATL-01', 'Truck DEN-01']);

  await app.signIn('jamie', 'summit');
  await app.open('#/');
  await expect(app.trucks()).toHaveText(['Truck ATL-01']);
  await app.open('#/truck/summit-den-01');
  await app.expectDenied('Truck DEN-01');
});

test('Ava, platform operator: every truck, transfers, the organizations console', async ({
  app,
}) => {
  await app.signIn('ava', 'acme');
  await app.open('#/');
  await expect(app.trucks()).toHaveCount(7);
  await expect(app.trucks().filter({ hasText: 'Truck PHX-02' })).toHaveCount(1);

  await app.open('#/truck/acme-hou-01');
  await expect(app.heading('Truck HOU-01')).toBeVisible();
  await expect(app.button('Transfer to this organization')).toBeVisible();

  await app.open('#/organizations');
  await expect(app.heading('Organizations')).toBeVisible();
  await expect(app.main.locator('table.fleet tbody td strong')).toHaveText([
    'Acme Freight',
    'Lone Star Logistics',
    'Summit Freight Group',
    'Mesa Fleet Services',
  ]);
  await expect(app.button('Delete')).toHaveCount(4);
});

test('Olivia, Acme admin: the fleet without unassigned trucks, people, no console', async ({
  app,
}) => {
  await app.signIn('olivia', 'acme');
  await app.open('#/');
  await expect(app.trucks()).toHaveCount(6);
  await expect(app.trucks().filter({ hasText: 'Truck PHX-02' })).toHaveCount(0);

  await app.open('#/people');
  await expect(app.heading('People')).toBeVisible();
  await expect(app.button('Give role')).toBeVisible();
  await expect(app.button('Save certifications').first()).toBeVisible();

  await app.open('#/organizations');
  await expect(app.main).toContainText('Only the platform staff manage organizations');
  await expect(app.button('Delete')).toHaveCount(0);
});

test('Pat, partner technician: the two named trucks only', async ({ app }) => {
  await app.signIn('pat', 'acme');
  await app.open('#/');
  await expect(app.trucks()).toHaveText(['Truck DAL-01', 'Truck DAL-02']);
});

test('Jordan, portable tier 3: advanced service for Lone Star, not across organizations', async ({
  app,
}) => {
  await app.signIn('jordan', 'lonestar');
  await app.open('#/truck/lonestar-ftw-01');
  await expect(app.heading('Truck FTW-01')).toBeVisible();
  await expect(app.button('Run advanced service')).toBeVisible();

  await app.open('#/truck/acme-dal-01');
  await app.expectDenied('Truck DAL-01');
});
