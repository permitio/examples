/**
 * Where the browser test runs. Supabase is the local stack (`supabase start`) and must be running
 * before the test, with its Edge Functions pointed at the Permit stand-in (see README.md).
 */
function port(name: string, fallback: number): number {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : Number(value);
}

export const APP_PORT = port('E2E_APP_PORT', 3100);
export const APP_URL = `http://localhost:${APP_PORT}`;
export const PERMIT_PORT = port('E2E_PERMIT_PORT', 7799);
