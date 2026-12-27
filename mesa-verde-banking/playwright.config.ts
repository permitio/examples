import { defineConfig, devices } from '@playwright/test';

/**
 * The visual smoke test (e2e/), against the app at APP_PORT. Start the stack first: the README's
 * "Visual smoke test" section has the command. The tests share the demo users and Better Auth's
 * sign-in rate limit, so they run one at a time.
 */
const ci = process.env['CI'] === 'true';

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  workers: 1,
  forbidOnly: ci,
  timeout: 60_000,
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${process.env['APP_PORT'] ?? '3000'}`,
    viewport: { width: 1440, height: 900 },
    locale: 'en-GB',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
