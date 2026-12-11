/**
 * Settings shared by playwright.config.ts, the mock PDP and the browser test. Nothing here reaches
 * the app outside `pnpm test:e2e`: the test server gets these values from playwright.config.ts.
 */

/** Host ports of the test servers. E2E_APP_PORT and E2E_PDP_PORT change them. */
export const APP_PORT = Number(process.env['E2E_APP_PORT'] ?? '3100');
export const PDP_PORT = Number(process.env['E2E_PDP_PORT'] ?? '7100');

export const APP_URL = `http://localhost:${APP_PORT}`;
export const PDP_URL = `http://127.0.0.1:${PDP_PORT}`;

/**
 * Encrypts the session cookies of the test server only. The test signs in by making a cookie with
 * this value, so it works against no app but the one playwright.config.ts starts.
 */
export const E2E_AUTH0_SECRET = 'playwright-only-secret-playwright-only-secret-0123';
