import permit from '@permitio/permit-js';
import { expect, type Page } from '@playwright/test';
import { test } from '@e2e/browser-test';
import {
  elementIframe,
  expectElementOf,
  hrefOf,
  LOGGED_IN,
  startOperation,
} from '@e2e/page-helpers';
import { STUB_EMBED_URL, STUB_ENV_ID, STUB_URL } from '@e2e/stub-settings';
import { LOGIN_METHOD_KEYS, LOGIN_METHODS } from '@/lib/login-methods';
import { PAGE_KEYS, PAGES, type PageKey } from '@/lib/pages';
import { DOCUMENT_ACTIONS, PERSONAS, ROLE_PERMISSIONS } from '@/lib/personas';
import { shownElement } from '@/lib/shown-element';

const CAROL = 'carol@example.com';

/** What the address of the page's element names. */
async function elementQuery(page: Page, key: PageKey): Promise<Record<string, string>> {
  const src = await elementIframe(page, key).getAttribute('src');
  return Object.fromEntries(new URL(src ?? '').searchParams);
}

test('the home page links each element page and login method, and lists the demo users', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Permit Elements demo' })).toBeVisible();
  for (const key of PAGE_KEYS) {
    await expect(
      page.getByRole('link', { name: new RegExp(`^${PAGES[key].title}`) }),
    ).toHaveAttribute('href', PAGES[key].href);
  }
  for (const { key } of PERSONAS) await expect(page.getByText(`(${key})`)).toBeVisible();
  for (const method of LOGIN_METHOD_KEYS) {
    await expect(page.getByRole('link', { name: LOGIN_METHODS[method].title })).toBeVisible();
  }
  await page.getByRole('link', { name: LOGIN_METHODS.header.title }).click();
  await expect(page).toHaveURL(hrefOf({ method: 'header' }));
  await expectElementOf(page, 'alice@example.com');
});

for (const method of LOGIN_METHOD_KEYS) {
  test(`The page fits a narrow phone, with the ${method} login`, async ({ page }) => {
    const width = 320;
    await page.setViewportSize({ width, height: 640 });
    await page.goto(hrefOf({ method }));
    await expectElementOf(page, 'alice@example.com');
    await expect(page.getByText('"sub": "alice@example.com"')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const stepNumber of await page.locator('h2 > span').all()) {
      expect(await stepNumber.boundingBox()).toMatchObject({ width: 24, height: 24 });
    }
  });
}

const members = PERSONAS.filter(({ isInvited, hasExpiredJwt }) => !isInvited && !hasExpiredJwt);
for (const { key: user, firstName, lastName, roles } of members) {
  for (const key of PAGE_KEYS) {
    const { title } = PAGES[key];
    const role = roles.default ?? 'viewer';

    test(`${title} as ${firstName} (${role})`, async ({ page }) => {
      await page.goto(hrefOf({ user }, key));
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page.getByRole('navigation').getByRole('link', { name: title })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(
        page.getByRole('link', { name: `${firstName} ${lastName} (${role})` }),
      ).toHaveAttribute('aria-current', 'true');
      await expect(page.getByText(LOGGED_IN)).toBeVisible();
      await expect(page.getByText(`"sub": "${user}"`)).toBeVisible();
      if (key === 'operationApproval') await startOperation(page);
      await expectElementOf(page, user, { key });
      const { resourceInstanceKey } = await elementQuery(page, key);
      await expect(elementIframe(page, key)).toHaveAttribute(
        'src',
        permit.elements.elementUrl({
          ...shownElement(key, { tenant: 'default', scope: 'tenant' }, resourceInstanceKey),
          envId: STUB_ENV_ID,
          darkMode: false,
          permitApiUrl: STUB_URL,
          embedUrl: STUB_EMBED_URL,
        }),
      );

      // The PDP's answers, as the policy gives them to the user's role.
      await page.getByRole('button', { name: 'Check document permissions' }).click();
      for (const action of DOCUMENT_ACTIONS) {
        const allowed = ROLE_PERMISSIONS[role].includes(action);
        await expect(page.getByRole('listitem').filter({ hasText: `${action}:` })).toHaveText(
          `${action}: ${allowed ? 'allowed' : 'denied'}`,
        );
      }
    });
  }
}

for (const embed of ['mount', 'iframe'] as const) {
  test(`Access to one document, shown with ${embed}`, async ({ page }) => {
    await page.goto(hrefOf({ user: CAROL, embed }, 'accessRequest'));
    await expectElementOf(page, CAROL, { key: 'accessRequest' });
    expect(await elementQuery(page, 'accessRequest')).not.toHaveProperty('resourceKey');
    await page.getByRole('link', { name: /^One document/ }).click();
    await expect(page).toHaveURL(
      hrefOf({ user: CAROL, embed, scope: 'document' }, 'accessRequest'),
    );
    await expect(elementIframe(page, 'accessRequest')).toHaveAttribute('src', /document-access/);
    await expectElementOf(page, CAROL, { key: 'accessRequest' });
    expect(await elementQuery(page, 'accessRequest')).toMatchObject({
      tenantKey: 'default',
      resourceKey: 'document',
      resourceInstanceKey: 'handbook',
    });

    // The picks stay when the visitor goes on to the element that shows the request.
    await page.getByRole('navigation').getByRole('link', { name: 'User Management' }).click();
    await expect(elementIframe(page)).toHaveAttribute('src', /document-members/);
    expect(await elementQuery(page, 'userManagement')).toMatchObject({
      resourceInstanceKey: 'handbook',
    });
  });

  test(`Each operation gets an approval of its own, shown with ${embed}`, async ({ page }) => {
    await page.goto(hrefOf({ user: CAROL, embed }, 'operationApproval'));
    await expect(page.getByText(LOGGED_IN)).toBeVisible();
    await expect(elementIframe(page, 'operationApproval')).toHaveCount(0);
    await startOperation(page);
    await expectElementOf(page, CAROL, { key: 'operationApproval' });
    const first = await elementQuery(page, 'operationApproval');
    expect(first).toMatchObject({
      tenantKey: 'default',
      resourceInstanceKey: expect.stringMatching(/^delete-/),
    });

    await startOperation(page);
    await expect
      .poll(async () => (await elementQuery(page, 'operationApproval'))['resourceInstanceKey'])
      .not.toBe(first['resourceInstanceKey']);

    // Another user has to start an operation of their own.
    await page.getByRole('link', { name: /^Bob Editor/ }).click();
    await expect(page.getByText(LOGGED_IN)).toBeVisible();
    await expect(elementIframe(page, 'operationApproval')).toHaveCount(0);
  });

  test(`Dark mode reaches the element, shown with ${embed}`, async ({ page }) => {
    await page.goto(hrefOf({ embed }, 'auditLogs'));
    await expect(elementIframe(page, 'auditLogs')).not.toHaveAttribute('src', /darkMode/);
    await page.getByRole('button', { name: 'Toggle dark mode' }).click();
    await expect(elementIframe(page, 'auditLogs')).toHaveAttribute('src', /darkMode=true/);
    await expectElementOf(page, 'alice@example.com', { key: 'auditLogs' });
  });
}
