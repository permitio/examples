import { defineConfig, devices } from '@playwright/test';

// The app must already be running: `docker compose up --build --wait` in this folder starts it with
// the mock PDP. BASE_URL points the test at another instance (one using a real Permit).
const baseURL = process.env['BASE_URL'] ?? `http://127.0.0.1:${process.env['APP_PORT'] ?? '8080'}`;

export default defineConfig({
  testDir: 'tests',
  // The personas share one app, and later steps use the blogs and comments earlier ones created.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium' }],
});
