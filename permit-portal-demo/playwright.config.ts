import { defineConfig, devices } from '@playwright/test';

import { ports, urls } from '#e2e/urls';

// The visual smoke test runs the portal and the Great Eagle systems from source, against
// e2e/fake-permit.ts in place of the PDP and Permit's API.
//
// Both apps send every PDP check and API call to fake-permit. The key only reaches it; in record
// mode (FAKE_PERMIT_RECORD_*) fake-permit forwards it to the real PDP and API.
const permitEnv = {
  PERMIT_API_URL: urls.fakePermit,
  PERMIT_PDP_URL: urls.fakePermit,
  PERMIT_API_KEY: process.env['PERMIT_API_KEY'] || 'fake-permit-key',
};

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  outputDir: 'e2e/results',
  // The pages share one portal, one decision log and one Great Eagle store: one test at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env['CI']
    ? [['list'], ['html', { open: 'never', outputFolder: 'e2e/report' }]]
    : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: [
    {
      name: 'fake-permit',
      command: 'pnpm exec tsx e2e/fake-permit.ts',
      url: `${urls.fakePermit}/__fake/health`,
      env: { FAKE_PERMIT_PORT: ports.fakePermit },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      name: 'great-eagle-systems',
      command: 'pnpm exec tsx apps/great-eagle-systems/src/index.ts',
      url: `${urls.systems}/healthz`,
      env: { ...permitEnv, PORT: ports.systems, PORTAL_INTERNAL_URL: urls.portal },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      name: 'portal',
      // Serves the web app from apps/portal/dist/web: `pnpm test:visual` builds it first.
      command: 'pnpm exec tsx apps/portal/src/server/index.ts',
      url: `${urls.portal}/healthz`,
      env: {
        ...permitEnv,
        PORT: ports.portal,
        PROFILE: 'visual-test',
        GREAT_EAGLE_SYSTEMS_URL: urls.systems,
      },
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
