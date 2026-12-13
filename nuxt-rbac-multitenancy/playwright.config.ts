import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// The browser test runs the built app (`pnpm build` first) against e2e/fake-permit.ts, a stand-in
// for the PDP and Permit's API, so it needs no Permit account and no Docker. Each run starts both
// servers afresh: an empty data directory, and Permit as the setup script leaves it.
const APP_PORT = 4310;
const FAKE_PERMIT_PORT = 4311;
const fakePermitUrl = `http://127.0.0.1:${FAKE_PERMIT_PORT}`;

export default defineConfig({
  testDir: 'e2e',
  // The tests share the app's data (the order placed in one is fulfilled in the next), so they run
  // one at a time, in order, and a retry could only replay them against changed data.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: !!process.env['CI'],
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    viewport: { width: 1440, height: 900 },
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: `node e2e/fake-permit.ts ${FAKE_PERMIT_PORT}`,
      url: `${fakePermitUrl}/healthy`,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: 'node .output/server/index.mjs',
      url: `http://127.0.0.1:${APP_PORT}/customer`,
      reuseExistingServer: false,
      stdout: 'pipe',
      env: {
        PORT: String(APP_PORT),
        HOST: '127.0.0.1',
        DATA_DIR: mkdtempSync(join(tmpdir(), 'nuxt-rbac-e2e-')),
        NUXT_PERMIT_TOKEN: 'fake-permit-has-no-key',
        NUXT_PERMIT_PDP: fakePermitUrl,
        NUXT_PERMIT_API_URL: fakePermitUrl,
      },
    },
  ],
});
