/** Where the visual test's app and Permit stand-in listen, and the database it uses. */
export const PORTS = { app: 3292, permit: 7292 } as const;

/** The MongoDB the visual test uses; e2e/server.ts empties its database at start. */
export const E2E_MONGODB_URI =
  process.env['E2E_MONGODB_URI'] ??
  'mongodb://127.0.0.1:27017/support-desk-e2e?directConnection=true';
