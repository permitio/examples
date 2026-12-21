import { defineConfig, devices } from '@playwright/test';

/**
 * The end-to-end test of the running app (README.md, Tests). It opens `E2E_BASE_URL`, which must be
 * the address the app was started with (`APP_URL`): SuperTokens checks it on every request.
 */
export default defineConfig({
  testDir: '.',
  outputDir: '../test-results',
  // Each test signs up its own user; one worker keeps the load on the stack low.
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  reporter: process.env['CI'] ? [['list'], ['github']] : 'list',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env['E2E_BASE_URL'] || 'http://localhost:3000',
    viewport: { width: 1440, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write'],
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
