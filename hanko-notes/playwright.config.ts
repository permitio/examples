import { defineConfig, devices } from '@playwright/test';

/**
 * The end-to-end smoke test (e2e/), against the app that Compose runs with e2e/compose.e2e.yml and
 * the local-hanko profile. It starts nothing itself: see the README's "Tests".
 */
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  forbidOnly: process.env['CI'] !== undefined,
  reporter: process.env['CI'] === undefined ? 'list' : [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${process.env['APP_PORT'] ?? '3000'}`,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
