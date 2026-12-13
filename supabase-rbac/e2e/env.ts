/**
 * Where the browser test runs. Supabase is the local stack (`supabase start`) and must be running
 * before the test, with its Edge Functions pointed at the Permit stand-in (see README.md).
 */
function port(name: string, fallback: number): number {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : Number(value);
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set: give it the value the app was built with (README.md).`);
  }
  return value;
}

export const APP_PORT = port('E2E_APP_PORT', 5199);
export const APP_URL = `http://localhost:${APP_PORT}`;
export const PERMIT_PORT = port('E2E_PERMIT_PORT', 7798);
export const PERMIT_URL = `http://127.0.0.1:${PERMIT_PORT}`;

/** The local Supabase the app was built against, for the test's own calls to its REST API. */
export function supabaseApi(): { url: string; key: string } {
  return { url: required('VITE_SUPABASE_URL'), key: required('VITE_SUPABASE_KEY') };
}
