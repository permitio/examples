/**
 * Settings shared by playwright.config.ts, the mock PDP and the browser tests. E2E_APP_PORT and
 * E2E_PDP_PORT change the ports of the test servers.
 */
export const APP_PORT = Number(process.env['E2E_APP_PORT'] ?? '4400');
export const PDP_PORT = Number(process.env['E2E_PDP_PORT'] ?? '7400');

export const APP_URL = `http://127.0.0.1:${APP_PORT}`;
export const PDP_URL = `http://127.0.0.1:${PDP_PORT}`;

/** What the mock PDP does with checks: answer from a role (or no role), or fail. */
export type PdpMode = 'admin' | 'employee' | 'no-role' | 'error';
