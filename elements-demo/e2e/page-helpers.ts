import { expect, type Page } from '@playwright/test';
import { SIGNING_KEY_PATH } from '@e2e/stub-settings';
import { readSigningKey, signUserJwt } from '@/lib/jwt';
import { PAGES, type PageKey } from '@/lib/pages';
import { hrefWith, type Selection } from '@/lib/selection';

export const LOGGED_IN = 'Logged in to Permit Elements.';

/** The address of an element page. User Management unless `page` names another. */
export function hrefOf(selection: Partial<Selection>, page: PageKey = 'userManagement'): string {
  return hrefWith(PAGES[page].href, selection);
}

export function elementIframe(page: Page, key: PageKey = 'userManagement') {
  return page.locator(`iframe[title="${PAGES[key].title}"]`);
}

/** Starts the operation that needs an approval, on the Operation Approval page. */
export async function startOperation(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Delete a document' }).click();
}

/** Waits for the element, which shows whose session it has and in which tenant. */
export async function expectElementOf(
  page: Page,
  user: string,
  { tenant = 'default', key = 'userManagement' }: { tenant?: string; key?: PageKey } = {},
): Promise<void> {
  const frame = elementIframe(page, key).contentFrame();
  await expect(frame.getByText(`Signed in as ${user} in ${tenant}`)).toBeVisible();
}

/** The app gives this user's JWT to the page, whoever the visitor picks. */
export async function signInAs(page: Page, user: string): Promise<void> {
  const token = await signUserJwt(readSigningKey(SIGNING_KEY_PATH), user);
  await page.route('**/api/auth/jwt', (route) => route.fulfill({ json: { token } }));
}

/** The error panel's field `name`, such as "Code". */
export function errorField(page: Page, name: string) {
  return page
    .getByRole('alert')
    .getByRole('definition')
    .and(page.locator(`dt:text-is("${name}") + dd`));
}
