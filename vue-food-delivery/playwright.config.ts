// The browser tests (pnpm test:e2e): Playwright starts the mock PDP and the built app, then drives
// Chromium through every page as every demo user. No Permit account, PDP container or .env needed.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Below 32768: Linux may give any port from there up to an outgoing connection.
const PDP_PORT = 24766;
const APP_PORT = 24300;
const isCI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: 'e2e',
  // The tests share one app and its data, and the walk through depends on its order.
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
      command: 'node e2e/mock-pdp.ts',
      url: `http://127.0.0.1:${PDP_PORT}/healthy`,
      env: { PORT: String(PDP_PORT) },
      reuseExistingServer: false,
    },
    {
      // The app as Docker Compose runs it: the server serving the API and the built Vue app.
      command: 'pnpm build && node server/index.ts',
      url: `http://127.0.0.1:${APP_PORT}/customer`,
      timeout: 120_000,
      env: {
        PORT: String(APP_PORT),
        PERMIT_PDP_URL: `http://127.0.0.1:${PDP_PORT}`,
        // The SDK sends this to the PDP as its Bearer token; the mock PDP accepts any.
        PERMIT_API_KEY: 'mock-pdp',
        // A fresh store for each run, so every run starts from the demo menu with no orders.
        DATA_DIR: join(tmpdir(), `vue-food-delivery-e2e-${process.pid}`),
      },
      reuseExistingServer: false,
    },
  ],
});
