import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { AuthConfig } from '#src/config';

/** The profile the app keeps of a user, from Auth0's `/userinfo`. */
export interface Profile {
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
}

/** Who sent a request, as Auth0 says. The tests pass a fake. */
export interface Authenticator {
  /** Checks the access token and answers its subject (the Auth0 user ID); throws if it is bad. */
  verify(token: string): Promise<string>;
  /** The user's profile, from Auth0's `/userinfo` with the same token. */
  profile(token: string): Promise<Profile>;
}

const optionalText = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** Reads the fields the app keeps from a `/userinfo` answer. */
export function parseProfile(body: unknown): Profile {
  const info = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const email = info['email'];
  if (typeof email !== 'string' || email === '')
    throw new Error('Auth0 /userinfo returned no email: request the `email` scope');
  return {
    email,
    emailVerified: info['email_verified'] === true,
    firstName: optionalText(info['given_name']),
    lastName: optionalText(info['family_name']),
  };
}

/**
 * Checks Auth0 access tokens: RS256, signed by a key from the tenant's JWKS, issued by the tenant
 * for the example's API (AUTH0_AUDIENCE).
 */
export function createAuth0Authenticator(config: AuthConfig): Authenticator {
  const jwks = createRemoteJWKSet(new URL(`${config.baseUrl}/.well-known/jwks.json`));
  return {
    async verify(token) {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: `${config.baseUrl}/`,
        audience: config.audience,
        algorithms: ['RS256'],
      });
      if (typeof payload.sub !== 'string' || payload.sub === '')
        throw new Error('The access token has no subject');
      return payload.sub;
    },
    async profile(token) {
      const response = await fetch(`${config.baseUrl}/userinfo`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Auth0 /userinfo answered HTTP ${response.status}`);
      return parseProfile(await response.json());
    },
  };
}
