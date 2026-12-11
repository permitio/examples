import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, APP_URL, E2E_AUTH0_SECRET, PDP_PORT, PDP_URL } from '#e2e/env';

const CI = process.env['CI'] !== undefined && process.env['CI'] !== '';

/**
 * The browser test: the built app (`pnpm build` first) against the mock PDP in e2e/mock-pdp.ts.
 * Auth0 is set up for a tenant that is never called (the test signs in with session cookies) and
 * the Permit API URL points nowhere, so the run needs no Auth0 tenant and no Permit account.
 */
export default defineConfig({
  testDir: 'e2e',
  // The task list lives in the server's memory, so the tests run one at a time.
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
      command: `node_modules/.bin/next start --port ${APP_PORT}`,
      url: APP_URL,
      env: {
        NODE_ENV: 'production',
        AUTH0_DOMAIN: 'example.auth0.test',
        AUTH0_CLIENT_ID: 'playwright-client-id',
        AUTH0_CLIENT_SECRET: 'playwright-client-secret',
        AUTH0_SECRET: E2E_AUTH0_SECRET,
        APP_BASE_URL: APP_URL,
        PERMIT_API_KEY: 'playwright-api-key',
        PERMIT_API_URL: 'http://127.0.0.1:9',
        PERMIT_PDP_URL: PDP_URL,
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
