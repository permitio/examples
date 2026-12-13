import { defineConfig, devices } from '@playwright/test';

/**
 * The browser smoke test (e2e/smoke.spec.ts). It drives the running app, with the stand-in PDP and
 * model (../e2e/compose.yml). See the README's Tests section. Always headless.
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env['APP_URL'] ?? 'http://127.0.0.1:3000',
    ...devices['Desktop Chrome'],
    headless: true,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
