import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, APP_URL, EXTERNAL_APP_URL, PERMIT_PORT, PERMIT_URL } from '#e2e/env';

const CI = process.env['CI'] !== undefined && process.env['CI'] !== '';

/**
 * The browser tests, in one of two modes:
 *
 * - `pnpm test:e2e` (CI): Playwright starts the mock Permit server (e2e/mock-permit.ts) and the built
 *   app (`pnpm build` first) against it, so the run needs no Permit account.
 * - `E2E_BASE_URL=http://localhost:3000 pnpm test:e2e`: the tests drive an app that is already
 *   running against your Permit environment and its PDP (Docker Compose or `pnpm dev`).
 */
export default defineConfig({
  testDir: 'e2e',
  // The tests share the server's task list and build on each other, so they run in order, once:
  // a retry would start again from a list the failed run already changed.
  workers: 1,
  fullyParallel: false,
  forbidOnly: CI,
  retries: 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: APP_URL,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer:
    EXTERNAL_APP_URL === ''
      ? [
          {
            command: 'node_modules/.bin/tsx e2e/serve-mock-permit.ts',
            url: `${PERMIT_URL}/healthy`,
            env: { E2E_PERMIT_PORT: String(PERMIT_PORT) },
            reuseExistingServer: false,
            stdout: 'pipe',
          },
          {
            command: `node_modules/.bin/next start --port ${APP_PORT}`,
            // The users list answers only once the app reaches the mock Permit server.
            url: `${APP_URL}/api/users`,
            env: {
              NODE_ENV: 'production',
              PERMIT_API_KEY: 'e2e-api-key',
              PERMIT_API_URL: PERMIT_URL,
              PERMIT_PDP_URL: PERMIT_URL,
            },
            reuseExistingServer: false,
            timeout: 60_000,
          },
        ]
      : [],
});
