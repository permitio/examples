import { defineConfig, devices } from '@playwright/test';

const CI = process.env['CI'] !== undefined;

// The smoke test runs against the Compose stack (docker compose up from the example's folder),
// so the page talks to the real Cedar agent that OPAL keeps in sync.
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: CI,
  retries: 0,
  workers: 1,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env['APP_URL'] ?? 'http://127.0.0.1:3000',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
});
