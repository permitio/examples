import { defineConfig, devices } from '@playwright/test';
import { PORTS, STYTCH } from '#e2e/fixture';

const CI = process.env['CI'] !== undefined;
// With PERMIT_PDP_URL set (and PERMIT_API_URL and PERMIT_API_KEY), the app asks that PDP and API
// instead of e2e/mock-permit.ts. Run `pnpm setup-policy` against that environment first.
const realPermit = process.env['PERMIT_PDP_URL'] !== undefined;
const MOCK_PERMIT = `http://127.0.0.1:${PORTS.permit}`;
const STYTCH_URL = `http://127.0.0.1:${PORTS.stytch}`;

const stytchEnv = {
  STYTCH_PROJECT_ID: STYTCH.projectId,
  STYTCH_SECRET: STYTCH.secret,
  STYTCH_WEBHOOK_SECRET: STYTCH.webhookSecret,
};

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: CI,
  retries: 0,
  workers: 1,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORTS.dashboard}`,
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
            command: 'node e2e/mock-permit.ts',
            url: `${MOCK_PERMIT}/healthy`,
            reuseExistingServer: false,
            stdout: 'pipe' as const,
          },
        ]),
    {
      // The app's own entry point, as Docker runs it.
      command: 'node src/index.ts',
      url: `http://127.0.0.1:${PORTS.app}/healthy`,
      reuseExistingServer: false,
      stdout: 'pipe',
      env: {
        PORT: String(PORTS.app),
        DASHBOARD_PORT: String(PORTS.dashboard),
        PERMIT_API_KEY: process.env['PERMIT_API_KEY'] ?? 'e2e-mock-permit',
        PERMIT_API_URL: process.env['PERMIT_API_URL'] ?? MOCK_PERMIT,
        PERMIT_PDP_URL: process.env['PERMIT_PDP_URL'] ?? MOCK_PERMIT,
        STYTCH_API_URL: STYTCH_URL,
        ...stytchEnv,
      },
    },
    {
      // The mock Stytch: once the app answers, it sends an event for each seed member.
      command: 'node mock/server.ts',
      url: `${STYTCH_URL}/healthy`,
      reuseExistingServer: false,
      stdout: 'pipe',
      env: {
        MOCK_STYTCH_PORT: String(PORTS.stytch),
        MOCK_STYTCH_WEBHOOK_URL: `http://127.0.0.1:${PORTS.app}/webhooks/stytch`,
        ...stytchEnv,
      },
    },
  ],
});
