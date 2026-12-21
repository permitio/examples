/**
 * Settings shared by playwright.config.ts and the mock Permit server. Nothing here reaches the app
 * outside `pnpm test:e2e`: playwright.config.ts passes these values to the server it starts.
 */

/** Host ports of the test servers. E2E_APP_PORT and E2E_PERMIT_PORT change them. */
export const APP_PORT = Number(process.env['E2E_APP_PORT'] ?? '3100');
export const PERMIT_PORT = Number(process.env['E2E_PERMIT_PORT'] ?? '7100');

export const PERMIT_URL = `http://127.0.0.1:${PERMIT_PORT}`;

/**
 * An app that is already running against your Permit environment, such as `http://localhost:3000`
 * from Docker Compose. Empty: Playwright starts the built app against the mock Permit server
 * instead.
 */
export const EXTERNAL_APP_URL = process.env['E2E_BASE_URL'] ?? '';

export const APP_URL = EXTERNAL_APP_URL === '' ? `http://localhost:${APP_PORT}` : EXTERNAL_APP_URL;
