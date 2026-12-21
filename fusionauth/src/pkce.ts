import { createHash, randomBytes } from 'node:crypto';

/**
 * Proof Key for Code Exchange (RFC 7636): the app keeps a random verifier in the session and sends
 * FusionAuth only its SHA-256 hash, so a stolen authorization code is useless without the session.
 */

/** A random code verifier: 32 bytes, base64url, 43 characters. */
export function generateVerifier(): string {
  return randomBytes(32).toString('base64url');
}

/** The S256 challenge for a verifier. */
export function challengeFor(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

/** A random `state` value, which ties FusionAuth's redirect back to the sign-in that started it. */
export function generateState(): string {
  return randomBytes(16).toString('base64url');
}
