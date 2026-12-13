/**
 * Settings shared by e2e/run.ts, the mock Permit server and cypress.config.ts. Nothing here reaches
 * the app outside `pnpm test:e2e`: e2e/run.ts passes these values to the server it starts.
 */

/** Host ports of the test servers. E2E_APP_PORT and E2E_PERMIT_PORT change them. */
export const APP_PORT = Number(process.env['E2E_APP_PORT'] ?? '3100');
export const PERMIT_PORT = Number(process.env['E2E_PERMIT_PORT'] ?? '7100');

export const APP_URL = `http://localhost:${APP_PORT}`;
export const PERMIT_URL = `http://127.0.0.1:${PERMIT_PORT}`;
