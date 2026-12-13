import { defineConfig, devices } from '@playwright/test';
import { APP_URL, AUDIENCE, CLIENT_ID, IDP_URL, PORTS } from '#e2e/fixture';

const CI = process.env['CI'] !== undefined;
// With PERMIT_PDP_URL set, the app asks that PDP (and PERMIT_API_URL) instead of the mock.
const realPermit = process.env['PERMIT_PDP_URL'] !== undefined;
const mockPermitUrl = `http://127.0.0.1:${PORTS.permit}`;

/**
 * The browser test (`pnpm test:e2e`), on the built client (`pnpm build` first). Playwright starts
 * the mock Auth0, the mock Permit and the app, with a database in memory.
 */
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: CI,
  retries: 0,
  workers: 1,
  timeout: 60_000,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: APP_URL,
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
    {
      command: 'node e2e/mock-auth0.ts',
      url: `${IDP_URL}/healthy`,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    ...(realPermit
      ? []
      : [
          {
            command: 'node e2e/mock-permit.ts',
            url: `${mockPermitUrl}/healthy`,
            reuseExistingServer: false,
            stdout: 'pipe' as const,
          },
        ]),
    {
      command: 'node src/index.ts',
      url: `${APP_URL}/healthcheck`,
      reuseExistingServer: false,
      stdout: 'pipe',
      env: {
        PORT: String(PORTS.app),
        DB_PATH: ':memory:',
        AUTH0_DOMAIN: IDP_URL,
        AUTH0_CLIENT_ID: CLIENT_ID,
        AUTH0_AUDIENCE: AUDIENCE,
        PERMIT_API_KEY: realPermit ? (process.env['PERMIT_API_KEY'] ?? '') : 'e2e-without-permit',
        PERMIT_API_URL: realPermit
          ? (process.env['PERMIT_API_URL'] ?? 'https://api.permit.io')
          : mockPermitUrl,
        PERMIT_PDP_URL: realPermit ? (process.env['PERMIT_PDP_URL'] ?? '') : mockPermitUrl,
      },
    },
  ],
});
