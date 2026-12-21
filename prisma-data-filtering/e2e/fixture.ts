/** Where the browser test's app and stand-in PDP listen, and the databases the tests use. */
export const PORTS = { app: 3473, pdp: 7473 } as const;

const POSTGRES = 'postgresql://postgres:postgres@127.0.0.1:5432';

/** The database the browser test uses; e2e/server.ts writes the demo rows to it at start. */
export const E2E_DATABASE_URL = process.env['E2E_DATABASE_URL'] ?? `${POSTGRES}/deals_e2e`;

/** The database vitest uses; test/global-setup.ts creates its tables. */
export const TEST_DATABASE_URL = process.env['TEST_DATABASE_URL'] ?? `${POSTGRES}/deals_test`;
