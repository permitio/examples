import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, APP_URL, PDP_PORT, PDP_URL } from '#e2e/env';

const CI = process.env['CI'] !== undefined && process.env['CI'] !== '';

/**
 * The end-to-end tests: the built app (`pnpm build` first) against the mock PDP in e2e/mock-pdp.ts.
 * The Permit API URL points nowhere, so the run needs no Permit account.
 */
export default defineConfig({
  testDir: 'e2e',
  // The mock PDP holds one role for the user, so the tests run one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: APP_URL,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: [
    {
      command: 'node_modules/.bin/tsx e2e/mock-pdp.ts',
      url: `${PDP_URL}/healthy`,
      env: { E2E_PDP_PORT: String(PDP_PORT) },
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: 'node dist/server/entry.mjs',
      url: `${APP_URL}/favicon.svg`,
      env: {
        HOST: '127.0.0.1',
        PORT: String(APP_PORT),
        PERMIT_API_KEY: 'playwright-api-key',
        PERMIT_API_URL: 'http://127.0.0.1:9',
        PERMIT_PDP_URL: PDP_URL,
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
