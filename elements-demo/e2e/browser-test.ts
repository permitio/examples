import { expect, test as base } from '@playwright/test';

/**
 * Fails a test on any browser console error, uncaught page error, failed request or HTTP error
 * answer, in the page or its iframes. Screenshots of the failed page go to the test's output.
 */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('requestfailed', (request) => {
        problems.push(`request failed: ${request.url()} (${request.failure()?.errorText})`);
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
