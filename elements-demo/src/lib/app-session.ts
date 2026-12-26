import { decodeJwt } from 'jose';
import { oidcSettings, signingKeyPath } from '@/lib/env';
import { readSigningKey, verifyUserJwt } from '@/lib/jwt';
import { verifyIdToken } from '@/lib/oidc-server';

/** The app's own session cookie, for the cookie login. It holds the signed-in user's JWT. */
export const SESSION_COOKIE = 'elements-demo-session';

/**
 * The Permit user key of the signed-in user a JWT names: a demo user's JWT, which the app signed,
 * or the ID token of a user signed in with OIDC. Throws when the JWT does not verify.
 */
export async function userOfJwt(jwt: string): Promise<string> {
  const oidc = oidcSettings();
  if (oidc !== null && decodeJwt(jwt).iss === oidc.issuer) {
    return (await verifyIdToken(jwt, oidc)).sub;
  }
  return verifyUserJwt(readSigningKey(signingKeyPath()), jwt);
}
