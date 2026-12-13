import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, APP_URL, PERMIT_URL } from '#e2e/env';

const CI = process.env['CI'] !== undefined && process.env['CI'] !== '';

/**
 * The browser test: the built app (`pnpm build` first) against the local Supabase stack, whose Edge
 * Functions call the Permit stand-in in e2e/mock-permit.ts. Start Supabase first, with
 * PERMIT_API_URL and PERMIT_PDP_URL set to http://host.docker.internal:7798 (README.md, "Tests").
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
      command: 'node e2e/mock-permit.ts',
      url: `${PERMIT_URL}/healthy`,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: `node_modules/.bin/vite preview --port ${APP_PORT}`,
      url: APP_URL,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
