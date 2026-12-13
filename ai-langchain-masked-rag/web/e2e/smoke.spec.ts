import { expect, test, type Page } from '@playwright/test';

import { PRODUCT_KEYS, forbiddenFor, levelsOf } from '@/e2e/forbidden';

const PERSONAS = ['callum', 'ines', 'noor', 'odalys', 'sefa'];
const LLM_URL = process.env['LLM_URL'] ?? 'http://127.0.0.1:11434';
const BRIEF = '/documents/humblerook-design-brief';
const QUESTION = 'What is the Humblerook made of, and what does it cost to make?';

async function as(page: Page, persona: string) {
  const url = new URL(test.info().project.use.baseURL ?? 'http://127.0.0.1:3000');
  await page
    .context()
    .addCookies([{ name: 'persona', value: persona, domain: url.hostname, path: '/' }]);
}

function leaks(text: string, forbidden: string[]): string[] {
  return forbidden.filter((value) => text.includes(value));
}

test.describe.configure({ mode: 'serial' });

for (const persona of PERSONAS) {
  test(`${persona} sees each product at their level and no hidden value`, async ({ page }) => {
    await as(page, persona);
    await page.goto('/');
    const levels = levelsOf(persona);
    for (const key of PRODUCT_KEYS) {
      const level = levels[key] ?? null;
      const card = page.locator(`[data-product="${key}"]`);
      if (level === null) {
        await expect(card).toHaveCount(0);
      } else {
        await expect(card).toHaveAttribute('data-level', level);
        await expect(card.locator(`[data-slot="badge"][data-level="${level}"]`)).toBeVisible();
      }
    }
    if (PRODUCT_KEYS.some((key) => levels[key] === 'masked')) {
      const bar = page.locator('[data-redacted]').first();
      await expect(bar).toHaveAttribute('aria-label', /^Hidden at your access level \(Masked\)\./);
      // Focus can land before hydration attaches the tooltip's handlers, so focus again until it
      // opens.
      await expect(async () => {
        await bar.blur();
        await bar.focus();
        await expect(page.getByRole('tooltip')).toContainText('needs Full access', {
          timeout: 1000,
        });
      }).toPass();
    }
    expect(leaks(await page.content(), forbiddenFor(persona))).toEqual([]);
  });
}

test('odalys shares the design brief with sefa, who can then read it', async ({ page }) => {
  await as(page, 'odalys');
  await page.goto(BRIEF);
  const panel = page.getByTestId('sharing-panel');
  await panel.getByLabel('Person').click();
  await page.getByRole('option', { name: 'Sefa Matagi' }).click();
  await panel.getByLabel('Level').click();
  await page.getByRole('option', { name: 'Full' }).click();
  await panel.getByRole('button', { name: 'Share' }).click();
  await expect(panel.locator('[data-share="sefa"]')).toContainText('Full');

  await as(page, 'sefa');
  await page.goto(BRIEF);
  await expect(page.getByText('The eyes are embroidered, not plastic.')).toBeVisible();
  await expect(page.getByTestId('sharing-panel')).toHaveCount(0);
});

test('the model is given nothing hidden from sefa', async ({ page, request }) => {
  await request.delete(`${LLM_URL}/requests`);
  await as(page, 'sefa');
  await page.goto('/assistant');
  await expect(page.getByTestId('asking-as')).toHaveText('Asking as Sefa Matagi');
  await page.getByRole('button', { name: QUESTION }).click();
  const answer = page.getByTestId('answer').first();
  await expect(answer.getByTestId('answer-text')).toBeVisible();
  await expect(answer.locator('[data-source="humblerook"][data-level="masked"]')).toBeVisible();
  await expect(answer.locator('[data-source="humblerook-design-brief"]')).toHaveAttribute(
    'data-level',
    'full',
  );
  const prompts = (await (await request.get(`${LLM_URL}/requests`)).json()) as unknown[];
  expect(prompts.length).toBeGreaterThan(0);
  const sent = JSON.stringify(prompts);
  expect(sent).toContain('brushed cotton twill');
  expect(leaks(sent, forbiddenFor('sefa', 'brief_shared_full'))).toEqual([]);
});

test('odalys removes the share', async ({ page }) => {
  await as(page, 'odalys');
  await page.goto(BRIEF);
  const share = page.locator('[data-share="sefa"]');
  await share.getByRole('button', { name: 'Remove' }).click();
  await expect(share).toHaveCount(0);
});

test('both appearances render readable level badges', async ({ page }) => {
  await as(page, 'callum');
  await page.goto('/');
  const html = page.locator('html');
  for (const appearance of ['light', 'dark']) {
    const isDark = await html.evaluate((element) => element.classList.contains('dark'));
    if (isDark !== (appearance === 'dark')) {
      await page.getByTestId('appearance-toggle').click();
      await expect(page.getByTestId('appearance-toggle')).toHaveAttribute(
        'aria-label',
        new RegExp(`^Appearance: ${appearance}\\.`),
      );
      // The badges' colours animate; a fresh load measures the settled ones.
      await page.reload();
    }
    const ratios = await page.locator('[data-slot="badge"]').evaluateAll((badges) => {
      const lum = (rgb: string) => {
        const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
        const lin = [r, g, b].map((c = 0) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * (lin[0] ?? 0) + 0.7152 * (lin[1] ?? 0) + 0.0722 * (lin[2] ?? 0);
      };
      return badges.map((badge) => {
        const style = getComputedStyle(badge);
        const [a, b] = [lum(style.color), lum(style.backgroundColor)].sort((x, y) => y - x);
        return ((a ?? 0) + 0.05) / ((b ?? 0) + 0.05);
      });
    });
    expect(ratios.length).toBeGreaterThan(0);
    for (const ratio of ratios) expect(ratio, appearance).toBeGreaterThanOrEqual(4.5);
  }
});
