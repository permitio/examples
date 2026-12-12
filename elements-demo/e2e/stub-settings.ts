import { resolve } from 'node:path';

/**
 * Where the browser test runs the app and the Permit stand-in, and the fake values the stand-in
 * answers with. None of them is a real credential.
 */
export const APP_URL = 'http://localhost:4310';
export const STUB_PORT = 4311;
/** On an IP address, so permit-js takes the stub's own origin as the Elements' origin. */
export const STUB_URL = `http://127.0.0.1:${STUB_PORT}`;
export const STUB_API_KEY = 'e2e-stub-api-key';
export const STUB_ENV_ID = 'e2e00000000040008000000000000001';
export const STUB_EMBED_URL = `${STUB_URL}/embed`;
/** Absolute: the standalone server runs from `.next/standalone`. */
export const SIGNING_KEY_PATH = resolve(import.meta.dirname, '../data/e2e-jwt-signing-key.json');

/** The test-only OIDC provider (`e2e/oidc-stub.ts`), and the one user who can sign in there. */
export const OIDC_STUB_PORT = 4312;
export const OIDC_STUB_ISSUER = `http://127.0.0.1:${OIDC_STUB_PORT}`;
export const OIDC_STUB_CLIENT_ID = 'e2e-oidc-client';
export const OIDC_STUB_USER = {
  sub: 'e2e-oidc-user-1',
  email: 'dana@example.com',
  given_name: 'Dana',
  family_name: 'Scully',
} as const;
