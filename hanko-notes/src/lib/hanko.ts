import { createRemoteJWKSet, errors, type JWTPayload, jwtVerify } from 'jose';
import { hankoServerApiUrl } from '@/lib/config';

/** The cookie the Hanko frontend SDK stores the session token (a JWT) in. */
export const SESSION_COOKIE = 'hanko';

/** The signed-in user, as the verified Hanko session token describes them. */
export interface HankoUser {
  id: string;
  email: string | undefined;
}

const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/** Hanko's signing keys, fetched from its JWKS endpoint and cached per URL by jose. */
function signingKeys(): ReturnType<typeof createRemoteJWKSet> {
  const url = new URL('.well-known/jwks.json', `${hankoServerApiUrl().replace(/\/$/, '')}/`);
  const key = url.toString();
  let keySet = keySets.get(key);
  if (keySet === undefined) {
    keySet = createRemoteJWKSet(url);
    keySets.set(key, keySet);
  }
  return keySet;
}

/** The primary email Hanko puts in the token's `email` claim, when the user has one. */
function emailOf(payload: JWTPayload): string | undefined {
  const claim = payload['email'];
  if (typeof claim !== 'object' || claim === null || !('address' in claim)) return undefined;
  return typeof claim.address === 'string' ? claim.address : undefined;
}

/** Errors that mean the token itself is bad, as opposed to Hanko being unreachable. */
const INVALID_TOKEN = [
  errors.JWTExpired,
  errors.JWTInvalid,
  errors.JWTClaimValidationFailed,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
];

/**
 * Verifies a Hanko session token against Hanko's signing keys and returns its user. Returns null
 * for a missing, malformed, expired or wrongly signed token; throws when Hanko's keys can't be
 * fetched.
 */
export async function verifySessionToken(token: string | undefined): Promise<HankoUser | null> {
  if (token === undefined || token === '') return null;
  try {
    const { payload } = await jwtVerify(token, signingKeys());
    if (payload.sub === undefined || payload.sub === '') return null;
    return { id: payload.sub, email: emailOf(payload) };
  } catch (error) {
    if (INVALID_TOKEN.some((type) => error instanceof type)) return null;
    throw error;
  }
}
