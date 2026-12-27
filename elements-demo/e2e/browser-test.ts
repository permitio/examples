import { expect, test as base } from '@playwright/test';
import { EMBED_ERROR_PATH } from '@e2e/stub-settings';

/** What the Elements SDK opens in a hidden iframe, and removes as soon as the page has answered. */
const HIDDEN_PAGES = ['/v2/auth/login_elements', '/v2/auth/logout', EMBED_ERROR_PATH];

/**
 * Fails a test on any browser console error, uncaught page error, failed request or HTTP error
 * answer, in the page or its iframes. Screenshots of the failed page go to the test's output.
 */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        // The answer itself is reported below, so a test that expects it finds it once.
        if (message.text().includes('the server responded with a status of')) return;
        if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('requestfailed', (request) => {
        const { pathname, searchParams } = new URL(request.url());
        const reason = request.failure()?.errorText;
        // Leaving a page while Next.js prefetches its links cancels those requests.
        if (searchParams.has('_rsc')) return;
        // WebKit now and then takes the end of the iframe for a cancelled request.
        if (reason === 'cancelled' && HIDDEN_PAGES.includes(pathname)) return;
        problems.push(`request failed: ${request.url()} (${reason})`);
      });
      page.on('response', (response) => {
        if (response.status() >= 400) {
          problems.push(
            `HTTP ${response.status()}: ${response.request().method()} ${response.url()}`,
          );
        }
      });
      await use(problems);
      expect(problems, 'browser console errors and failed requests').toEqual([]);
    },
    { auto: true },
  ],
});
