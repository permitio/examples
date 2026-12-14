import { expect, type Page, test } from '@playwright/test';

// The page in Chromium, for each demo user: which deals it lists (data filtering) and which prices
// and discounts it shows (field masking). The app asks the stand-in PDP, or a real one.

/** The table's rows, each as `deal | price | discount`. */
async function rows(page: Page): Promise<string[]> {
  return page.locator('#deals tbody tr').evaluateAll((trs) =>
    trs.map((tr) =>
      [...tr.querySelectorAll('td')]
        .filter((_td, i) => i === 0 || i >= 4)
        .map((td) => td.textContent?.trim() ?? '')
        .join(' | '),
    ),
  );
}

async function viewAs(page: Page, title: string) {
  await page.getByRole('radio', { name: new RegExp(`^${title}`) }).click();
  await expect(page.getByRole('radio', { name: new RegExp(`^${title}`) })).toHaveAttribute(
    'aria-checked',
    'true',
  );
}

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('#deals tbody tr')).not.toHaveCount(0);
});

test.afterEach(() => {
  expect(errors, 'the browser console has no errors').toEqual([]);
});

test('a pricing analyst sees every deal with its price and discount', async ({ page }) => {
  await viewAs(page, 'Pricing analyst');
  await expect
    .poll(() => rows(page))
    .toEqual([
      'Annual supply | $210,000 | 18%',
      'Spring restock | $48,000 | 12%',
      'Fleet tracking | $75,000 | 8%',
      'Clinic rollout | $132,000 | 15%',
      'Holiday promotion | $56,000 | 22%',
    ]);
  await expect(page.locator('#summary')).toHaveText('5 shown, prices on 5');
});

test("an account manager sees its region's deals, and prices on its own account only", async ({
  page,
}) => {
  await viewAs(page, 'Account manager');
  await expect
    .poll(() => rows(page))
    .toEqual([
      'Annual supply | $210,000 | 18%',
      'Spring restock | $48,000 | 12%',
      'Fleet tracking | Masked | Masked',
    ]);
  await expect(page.locator('#summary')).toHaveText('3 shown, prices on 2');
});

test('a sales rep sees its region with every price masked, as null in the API', async ({
  page,
}) => {
  await viewAs(page, 'Sales rep');
  await expect
    .poll(() => rows(page))
    .toEqual(['Clinic rollout | Masked | Masked', 'Holiday promotion | Masked | Masked']);
  await page.getByText('What the API answered').click();
  await expect(page.locator('#raw')).toContainText('"price": null');
  await expect(page.locator('#raw')).not.toContainText('132000');
});

test('a user with no role sees no deals', async ({ page }) => {
  await viewAs(page, 'Guest');
  await expect(page.getByText('Permit lets this user read no deals.')).toBeVisible();
  await expect(page.locator('#deals')).toBeHidden();
});
