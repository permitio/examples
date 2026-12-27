import { resolve } from 'node:path';

/**
 * Where the browser test runs the app and the stand-ins, and the fake values the stand-ins answer
 * with. None of them is a real credential.
 */
export const APP_URL = 'http://localhost:4310';
export const STUB_PORT = 4311;
/**
 * On localhost, so the Elements SDK takes the stub's own origin as the origin of the login answers,
 * and the browser sends its session cookie from the app's page: the app, the API and the embed are
 * one site.
 */
export const STUB_URL = `http://localhost:${STUB_PORT}`;
export const STUB_API_KEY = 'e2e-stub-api-key';
export const STUB_ENV_ID = 'e2e00000000040008000000000000001';
/** The embed stand-in (`e2e/embed-stub.ts`), on an origin of its own as Permit's embed is. */
export const EMBED_STUB_PORT = 4313;
export const STUB_EMBED_URL = `http://localhost:${EMBED_STUB_PORT}`;
export const EMBED_ERROR_PATH = '/static/embed_error.html';
/** Where the element placeholders ask the API stand-in whose session the browser has. */
export const STUB_SESSION_URL = `${STUB_URL}/e2e/session`;
/** Where a test creates an invitation, in place of an admin or of setup. */
export const STUB_INVITES_URL = `${STUB_URL}/e2e/invites`;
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
