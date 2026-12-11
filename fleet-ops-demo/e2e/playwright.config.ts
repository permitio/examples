import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * The browser test. It starts mockpermit (Permit's API, the PDP and its OPA in one test-only
 * server, answering from the seed and from testdata/decisions.json) and the app in front of it,
 * with no Permit key: the way CI runs it.
 *
 * With RECORD_PDP_URL set it records the fixture instead, against a real Permit environment set
 * up as the README says: the app reads Permit's API and the PDP's OPA directly, and mockpermit
 * passes every check to the real PDP and writes its decisions to testdata/decisions.json. That
 * needs RECORD_PERMIT_API_URL, RECORD_OPA_URL and RECORD_PERMIT_API_KEY too.
 */
const MOCK_PORT = 7291;
const APP_PORT = 3291;
const mockUrl = `http://127.0.0.1:${MOCK_PORT}`;

const record = process.env['RECORD_PDP_URL'];
const real = record
  ? {
      apiUrl: required('RECORD_PERMIT_API_URL'),
      opaUrl: required('RECORD_OPA_URL'),
      apiKey: required('RECORD_PERMIT_API_KEY'),
    }
  : undefined;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`RECORD_PDP_URL is set, so ${name} must be set too (see README)`);
  return value;
}

// The app reads its API key from a .env in its working folder. Against the mock it is a
// placeholder: mockpermit doesn't check it.
const demoDir = fileURLToPath(new URL('..', import.meta.url));
const runDir = fileURLToPath(new URL('.run/', import.meta.url));
mkdirSync(runDir, { recursive: true });
writeFileSync(`${runDir}.env`, `PERMIT_API_KEY=${real?.apiKey ?? 'e2e-mock-placeholder'}\n`, {
  mode: 0o600,
});

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  forbidOnly: !!process.env['CI'],
  retries: 0,
  workers: 1,
  timeout: 30_000,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    // The app answers only to localhost and 127.0.0.1 (see localOnly in internal/server/http.go).
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: [
    {
      command: 'go run ./e2e/mockpermit',
      cwd: demoDir,
      url: `${mockUrl}/healthy`,
      env: {
        MOCK_ADDR: `127.0.0.1:${MOCK_PORT}`,
        MOCK_DECISIONS: 'e2e/testdata/decisions.json',
        MOCK_PDP_UPSTREAM: record ?? '',
      },
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: 'go run ../../cmd/server',
      cwd: runDir,
      url: `http://127.0.0.1:${APP_PORT}/api/meta`,
      env: {
        // Only the key in .env counts; an empty one in the shell doesn't override it.
        PERMIT_API_KEY: '',
        PERMIT_API_URL: real?.apiUrl ?? mockUrl,
        PDP_URL: mockUrl,
        OPA_URL: real?.opaUrl ?? mockUrl,
        PORT: String(APP_PORT),
        PERMIT_PROJECT: '',
        PERMIT_ENV: '',
      },
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
  ],
});
