// The browser tests (pnpm test:e2e): Playwright starts the mock Permit (PDP and facts API) and the
// built app, then drives Chromium through the pages as each demo user. No Permit account, PDP
// container or .env needed.
import { defineConfig, devices } from '@playwright/test';

// Below 32768: Linux may give any port from there up to an outgoing connection.
const PERMIT_PORT = 22766;
const APP_PORT = 22300;
const isCI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: 'e2e',
  // The tests share one app and one mock Permit, and the walk through depends on its order.
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCI,
  retries: 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: [
    {
      command: 'node e2e/mock-permit.ts',
      url: `http://127.0.0.1:${PERMIT_PORT}/healthy`,
      env: { PORT: String(PERMIT_PORT) },
      reuseExistingServer: false,
    },
    {
      // The app as Docker Compose runs it: the server serving the API and the built React app.
      command: 'pnpm build && node server/index.ts',
      url: `http://127.0.0.1:${APP_PORT}/`,
      timeout: 120_000,
      env: {
        PORT: String(APP_PORT),
        PERMIT_PDP_URL: `http://127.0.0.1:${PERMIT_PORT}`,
        PERMIT_API_URL: `http://127.0.0.1:${PERMIT_PORT}`,
        // The SDK sends this as its Bearer token; the mock accepts any.
        PERMIT_API_KEY: 'mock-permit',
      },
      reuseExistingServer: false,
    },
  ],
});
