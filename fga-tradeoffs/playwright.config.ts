import { defineConfig, devices } from '@playwright/test';

const MOCK_PORT = 7768;
const APP_PORT = 3101;

/**
 * The browser test. By default it starts the mock Permit (e2e/mock-permit.ts) and the app in front
 * of it, with no Permit key, as CI runs it. With E2E_BASE_URL set it tests an app that is already
 * running instead, such as `docker compose up` against a real Permit environment.
 */
const externalBaseUrl = process.env['E2E_BASE_URL'];
const mock = `http://127.0.0.1:${MOCK_PORT}`;

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env['CI'],
  retries: 0,
  workers: 1,
  // A run against a real Permit syncs and waits for the PDP four times.
  timeout: externalBaseUrl ? 300_000 : 30_000,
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
          command: 'node e2e/mock-permit.ts',
          url: `${mock}/healthy`,
          env: { MOCK_PERMIT_PORT: String(MOCK_PORT) },
          reuseExistingServer: false,
          stdout: 'pipe',
        },
        {
          command: 'node src/server.ts',
          url: `http://127.0.0.1:${APP_PORT}/healthz`,
          env: {
            PORT: String(APP_PORT),
            PERMIT_API_URL: mock,
            PERMIT_PDP_URL: mock,
            OPA_URL: mock,
            // The mock checks no key.
            PERMIT_API_KEY: 'mock-permit-placeholder',
          },
          reuseExistingServer: false,
          stdout: 'pipe',
        },
      ],
});
