// The browser tests (pnpm test:e2e): Playwright starts the fake Permit, the Firebase Auth emulator
// with the demo users, and the built app, then signs in as each demo user and drives Chromium. No
// Permit account, Firebase project, PDP container or .env needed. Install the emulator once with
// `pnpm --dir emulator install --frozen-lockfile`.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Below 32768: Linux may give any port from there up to an outgoing connection.
const PERMIT_PORT = 23766;
const APP_PORT = 23300;
/** The Auth emulator's port in emulator/firebase.e2e.json. */
const EMULATOR_PORT = 23099;
const isCI = Boolean(process.env['CI']);
const permitUrl = `http://127.0.0.1:${PERMIT_PORT}`;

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
      command: 'node e2e/fake-permit.ts',
      url: `${permitUrl}/healthy`,
      env: { PORT: String(PERMIT_PORT) },
      reuseExistingServer: false,
    },
    {
      command: 'pnpm --dir emulator start:e2e',
      url: `http://127.0.0.1:${EMULATOR_PORT}/`,
      timeout: 60_000,
      reuseExistingServer: false,
    },
    {
      // The app as Docker Compose runs it: the backend serving the API and the built Vue app.
      command: 'pnpm build && node backend/src/index.ts',
      url: `http://127.0.0.1:${APP_PORT}/sign-in`,
      timeout: 120_000,
      env: {
        PORT: String(APP_PORT),
        PERMIT_PDP_URL: permitUrl,
        PERMIT_API_URL: permitUrl,
        // The SDK sends this to the fake Permit as its Bearer token; the fake accepts any.
        PERMIT_API_KEY: 'fake-permit',
        FIREBASE_PROJECT_ID: 'demo-food-delivery',
        FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${EMULATOR_PORT}`,
        VITE_FIREBASE_AUTH_EMULATOR_URL: `http://127.0.0.1:${EMULATOR_PORT}`,
        // A fresh store for each run, so every run starts from the demo menu with no orders.
        DATA_DIR: join(tmpdir(), `vue-firebase-e2e-${process.pid}`),
      },
      reuseExistingServer: false,
    },
  ],
});
