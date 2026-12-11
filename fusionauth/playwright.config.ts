import { defineConfig, devices } from '@playwright/test';

/**
 * The browser test (`pnpm test:e2e`). It drives the running Compose stack: start it first, with
 * `e2e/compose.e2e.yml` for the mock PDP (see the README's "Tests" section).
 */
export default defineConfig({
  testDir: 'e2e',
  // Both personas sign in to the same FusionAuth; one at a time keeps the runs alike.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env['E2E_APP_URL'] ?? 'http://localhost:3000',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
