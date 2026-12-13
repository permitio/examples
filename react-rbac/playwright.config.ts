// The browser tests (pnpm test:e2e): Playwright starts the mock PDP, the permission service and the
// built app, then drives Chromium through the dashboard as every demo user. No Permit account, PDP
// container or .env needed.
import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, APP_URL, PDP_PORT, PDP_URL, SERVICE_PORT, SERVICE_URL } from '#e2e/urls';

const isCI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: APP_URL,
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: [
    {
      command: 'node e2e/mock-pdp.ts',
      url: `${PDP_URL}/healthy`,
      env: { PORT: String(PDP_PORT) },
      reuseExistingServer: false,
    },
    {
      command: 'node server/server.ts',
      url: `${SERVICE_URL}/health`,
      env: {
        PERMISSIONS_PORT: String(SERVICE_PORT),
        APP_ORIGIN: APP_URL,
        PERMIT_PDP_URL: PDP_URL,
        // The SDK sends this to the PDP as its Bearer token; the mock PDP accepts any.
        PERMIT_API_KEY: 'mock-pdp',
      },
      reuseExistingServer: false,
    },
    {
      // The app as Docker Compose runs it: react-router-serve with the production build.
      command: 'pnpm build && pnpm start',
      url: APP_URL,
      timeout: 120_000,
      env: { PORT: String(APP_PORT), HOST: '127.0.0.1', PERMISSIONS_URL: SERVICE_URL },
      reuseExistingServer: false,
    },
  ],
});
