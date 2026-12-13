// The browser tests (pnpm test:e2e): Playwright starts the Firebase Auth Emulator, the mock Permit
// and the built app, then signs in as the demo users and drives Chromium through the app. No Permit
// account, Google account, PDP container or .env needed.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { EMULATOR_PROJECT_ID } from '#shared/demo';

const PERMIT_PORT = 37766;
const APP_PORT = 37300;
// Matches e2e/firebase.json.
const AUTH_HOST = '127.0.0.1:39099';
const isCI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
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
      command:
        'pnpm --dir emulator exec firebase emulators:start --only auth ' +
        `--project ${EMULATOR_PROJECT_ID} --config ../e2e/firebase.json`,
      url: `http://${AUTH_HOST}/`,
      timeout: 60_000,
      reuseExistingServer: false,
    },
    {
      command: 'node e2e/mock-permit.ts',
      url: `http://127.0.0.1:${PERMIT_PORT}/healthy`,
      env: { PORT: String(PERMIT_PORT) },
      reuseExistingServer: false,
    },
    {
      // The app as Docker Compose runs it: the backend serving the API and the built Vue app.
      command: 'pnpm build && node backend/src/index.ts',
      url: `http://127.0.0.1:${APP_PORT}/sign-in`,
      timeout: 120_000,
      env: {
        PORT: String(APP_PORT),
        PERMIT_PDP_URL: `http://127.0.0.1:${PERMIT_PORT}`,
        PERMIT_API_URL: `http://127.0.0.1:${PERMIT_PORT}`,
        // The SDK sends this as its Bearer token; the mock Permit accepts any.
        PERMIT_API_KEY: 'mock-permit',
        FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID,
        FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
        VITE_FIREBASE_AUTH_EMULATOR_URL: `http://${AUTH_HOST}`,
        // A fresh store for each run, so every run starts from the demo menu with no orders.
        DATA_DIR: join(tmpdir(), `vue-firebase-abac-rebac-e2e-${process.pid}`),
      },
      reuseExistingServer: false,
    },
  ],
});
