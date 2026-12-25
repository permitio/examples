import { createPrivateKey, createPublicKey, type JsonWebKey } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  calculateJwkThumbprint,
  exportJWK,
  generateKeyPair,
  importJWK,
  jwtVerify,
  SignJWT,
} from 'jose';
import { z } from 'zod';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';

const ALGORITHM = 'RS256';
const TOKEN_LIFETIME_SECONDS = 60 * 60;

/** The app's signing key: an RSA private key as a JWK, and its key id. */
export interface SigningKey {
  kid: string;
  privateJwk: JsonWebKey;
}

const signingKeySchema = z.object({
  kid: z.string().min(1),
  privateJwk: z.looseObject({ kty: z.literal('RSA'), d: z.string() }),
});

/** A new RSA key pair; its key id is the RFC 7638 thumbprint of the public key. */
export async function generateSigningKey(): Promise<SigningKey> {
  const { privateKey } = await generateKeyPair(ALGORITHM, { extractable: true });
  const privateJwk = await exportJWK(privateKey);
  const kid = await calculateJwkThumbprint(privateJwk);
  return { kid, privateJwk };
}

export function readSigningKey(path: string): SigningKey {
  if (!existsSync(path)) {
    throw new Error(
      `There is no signing key at ${path}. Run setup first (docker compose up, or ` +
        'pnpm demo:setup in dev mode): it creates the key and publishes its JWKS to Permit.',
    );
  }
  return signingKeySchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/**
 * The signing key at `path`, created there (readable by its owner only) if there is none yet, so a
 * second setup run keeps the key whose JWKS Permit already has.
 */
export async function ensureSigningKey(path: string): Promise<SigningKey> {
  if (existsSync(path)) return readSigningKey(path);
  const key = await generateSigningKey();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(key), { mode: 0o600, flag: 'wx' });
  return key;
}

/** The public half of the key as a JWKS: what Permit verifies the user JWTs with. */
export function publicJwks({ kid, privateJwk }: SigningKey): { keys: JsonWebKey[] } {
  const publicJwk = createPublicKey(createPrivateKey({ key: privateJwk, format: 'jwk' })).export({
    format: 'jwk',
  });
  return { keys: [{ ...publicJwk, kid, alg: ALGORITHM, use: 'sig' }] };
}

/**
 * A JWT for a user, as an identity provider would issue it after sign-in. A demo user's key is
 * their email address. Permit accepts an invitation only from a user whose email is verified.
 */
export async function signUserJwt(
  key: SigningKey,
  userKey: string,
  now: Date = new Date(),
): Promise<string> {
  const privateKey = await importJWK(key.privateJwk, ALGORITHM);
  return new SignJWT({ email: userKey, email_verified: true })
    .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT', kid: key.kid })
    .setSubject(userKey)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(Math.floor(now.getTime() / 1000) + TOKEN_LIFETIME_SECONDS)
    .sign(privateKey);
}

/**
 * The user of a JWT the app signed. Throws when the JWT has expired, or was signed with another key
 * or for another issuer or audience.
 */
export async function verifyUserJwt(key: SigningKey, token: string): Promise<string> {
  const publicKey = createPublicKey(createPrivateKey({ key: key.privateJwk, format: 'jwk' }));
  const { payload } = await jwtVerify(token, publicKey, {
    algorithms: [ALGORITHM],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
  return z.string().min(1).parse(payload.sub);
}
