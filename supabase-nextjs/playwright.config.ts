import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, APP_URL, PERMIT_PORT } from '#e2e/env';

const CI = process.env['CI'] !== undefined && process.env['CI'] !== '';

/**
 * The browser test: the built app (`pnpm build` first) against the local Supabase stack, whose Edge
 * Functions call the Permit stand-in in e2e/mock-permit.ts. Start Supabase first, with
 * PERMIT_API_URL and PERMIT_PDP_URL set to http://host.docker.internal:7799 (README.md, "Tests").
 */
export default defineConfig({
  testDir: 'e2e',
  // The tests share one Supabase database and one Permit stand-in.
  workers: 1,
  fullyParallel: false,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: APP_URL,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: [
    {
      command: 'node_modules/.bin/tsx e2e/mock-permit.ts',
      url: `http://127.0.0.1:${PERMIT_PORT}/healthy`,
      env: { E2E_PERMIT_PORT: String(PERMIT_PORT) },
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: `node_modules/.bin/next start --port ${APP_PORT}`,
      url: APP_URL,
      env: { NODE_ENV: 'production' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
