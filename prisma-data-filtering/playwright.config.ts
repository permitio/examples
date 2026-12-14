import { defineConfig, devices } from '@playwright/test';
import { PORTS } from '#e2e/fixture';

const CI = process.env['CI'] !== undefined;
// With PERMIT_PDP_URL set, e2e/server.ts asks that PDP (and PERMIT_API_URL) instead of the
// stand-in.
const realPermit = process.env['PERMIT_PDP_URL'] !== undefined;

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: CI,
  retries: 0,
  workers: 1,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORTS.app}`,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: [
    ...(realPermit
      ? []
      : [
          {
            command: 'node e2e/run-stand-in-pdp.ts',
            url: `http://127.0.0.1:${PORTS.pdp}/healthy`,
            reuseExistingServer: false,
            stdout: 'pipe' as const,
          },
        ]),
    {
      command: 'node e2e/server.ts',
      url: `http://127.0.0.1:${PORTS.app}/api/health`,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
  ],
});
