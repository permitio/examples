import { defineConfig, devices } from '@playwright/test';

// The visual test (pnpm test:visual) builds and starts the app against e2e/mock-permit.ts, which
// stands in for both Permit's REST API and the PDP, so it needs no Permit environment or key.
// To run it against a stack you started yourself, with a real PDP, set VISUAL_BASE_URL to the app.

const APP_URL = 'http://127.0.0.1:3957';
const MOCK_PERMIT_PORT = '7957';
const MOCK_PERMIT_URL = `http://127.0.0.1:${MOCK_PERMIT_PORT}`;
const externalApp = process.env['VISUAL_BASE_URL'];
const ci = process.env['CI'] !== undefined;

export default defineConfig({
  testDir: './e2e',
  // The tests change the demo data and put it back, so they run one at a time.
  workers: 1,
  forbidOnly: ci,
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: externalApp ?? APP_URL,
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    contextOptions: { reducedMotion: 'reduce' },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium' }],
  ...(externalApp === undefined
    ? {
        webServer: [
          {
            command: 'node e2e/mock-permit.ts',
            url: `${MOCK_PERMIT_URL}/healthy`,
            env: { MOCK_PERMIT_PORT },
          },
          {
            command: 'pnpm build && pnpm exec next start --hostname 127.0.0.1 --port 3957',
            url: APP_URL,
            timeout: 240_000,
            env: {
              // Not a key: the mock Permit accepts any token.
              PERMIT_API_KEY: 'visual-test-placeholder',
              PERMIT_API_URL: MOCK_PERMIT_URL,
              PERMIT_PDP_URL: MOCK_PERMIT_URL,
            },
          },
        ],
      }
    : {}),
});
