import { defineConfig, devices } from '@playwright/test';
import {
  APP_URL,
  EMBED_ERROR_PATH,
  OIDC_STUB_CLIENT_ID,
  OIDC_STUB_ISSUER,
  SIGNING_KEY_PATH,
  STUB_API_KEY,
  STUB_EMBED_URL,
  STUB_URL,
} from '@e2e/stub-settings';

const isCI = process.env['CI'] !== undefined;
const viewport = { width: 1440, height: 900 };

/**
 * The browser test: the app's production build, run against `e2e/permit-stub.ts` and
 * `e2e/embed-stub.ts` in place of Permit and the PDP, and `e2e/oidc-stub.ts` in place of an OIDC
 * provider such as Auth0. The app reads the same variables as in Compose; only their values point
 * at the stubs.
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  forbidOnly: isCI,
  retries: 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: APP_URL,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport } },
  ],
  webServer: [
    {
      command: 'tsx e2e/oidc-stub.ts',
      url: `${OIDC_STUB_ISSUER}/.well-known/openid-configuration`,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: 'tsx e2e/embed-stub.ts',
      url: `${STUB_EMBED_URL}${EMBED_ERROR_PATH}`,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: 'tsx e2e/permit-stub.ts',
      url: `${STUB_URL}/v2/api-key/scope`,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    // The standalone server, with its static files, as the Dockerfile's app image runs it.
    {
      command:
        'next build && cp -R .next/static .next/standalone/.next/ && ' +
        'node .next/standalone/server.js',
      url: APP_URL,
      reuseExistingServer: false,
      timeout: 240_000,
      env: {
        NEXT_TELEMETRY_DISABLED: '1',
        HOSTNAME: new URL(APP_URL).hostname,
        PORT: new URL(APP_URL).port,
        PERMIT_API_KEY: STUB_API_KEY,
        PERMIT_API_URL: STUB_URL,
        PERMIT_PDP_URL: STUB_URL,
        PERMIT_ELEMENTS_URL: STUB_EMBED_URL,
        PERMIT_ELEMENTS_API_URL: STUB_URL,
        JWT_SIGNING_KEY_PATH: SIGNING_KEY_PATH,
        OIDC_ISSUER: OIDC_STUB_ISSUER,
        OIDC_CLIENT_ID: OIDC_STUB_CLIENT_ID,
        // Set, so a developer's .env (which Next also reads) can't point it elsewhere.
        OIDC_JWKS_URL: `${OIDC_STUB_ISSUER}/jwks`,
      },
    },
  ],
});
