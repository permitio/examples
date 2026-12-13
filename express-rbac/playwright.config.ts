import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

const MOCK_PDP_PORT = 7318;
const APP_PORT = 3318;

/**
 * The browser test. By default it starts the mock PDP (e2e/mock-pdp.ts) and the app in front of it,
 * with no Permit key, as CI runs it. With E2E_BASE_URL set it tests an app that is already running
 * instead, such as `docker compose up` against a real Permit environment.
 */
const externalBaseUrl = process.env['E2E_BASE_URL'];

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env['CI'],
  retries: 0,
  workers: 1,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: externalBaseUrl ?? `http://127.0.0.1:${APP_PORT}`,
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: externalBaseUrl
    ? []
    : [
        {
          command: `node e2e/run-mock-pdp.ts ${MOCK_PDP_PORT}`,
          url: `http://127.0.0.1:${MOCK_PDP_PORT}/healthy`,
          reuseExistingServer: false,
          stdout: 'pipe',
        },
        {
          command: 'node src/server.ts',
          url: `http://127.0.0.1:${APP_PORT}/demo/users`,
          env: {
            PORT: String(APP_PORT),
            PERMIT_PDP_URL: `http://127.0.0.1:${MOCK_PDP_PORT}`,
            // The mock PDP checks that a Bearer token is sent, not what it is.
            PERMIT_API_KEY: 'mock-pdp-placeholder',
            ACCESS_TOKEN_SECRET: randomBytes(32).toString('hex'),
          },
          reuseExistingServer: false,
          stdout: 'pipe',
        },
      ],
});
