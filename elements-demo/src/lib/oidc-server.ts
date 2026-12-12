import type { JsonWebKey } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import type { OidcSettings } from '@/lib/env';

const FETCH_TIMEOUT_MS = 10_000;

const discoveryDocument = z.object({ issuer: z.string(), jwks_uri: z.string() });
const jwks = z.object({
  keys: z.array(z.looseObject({ kty: z.string(), use: z.string().optional() })),
});

/** The provider's OpenID discovery document URL, under its issuer. */
export function discoveryUrl(issuer: string): string {
  return `${issuer.endsWith('/') ? issuer : `${issuer}/`}.well-known/openid-configuration`;
}

async function fetchJson(url: string, fetchImpl: typeof fetch, hint: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not reach ${url}: ${reason}. ${hint}`, { cause: error });
  }
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}. ${hint}`);
  return (await response.json()) as unknown;
}

/**
 * Where the provider publishes its signing keys: OIDC_JWKS_URL, or the `jwks_uri` of the issuer's
 * discovery document. The document must name OIDC_ISSUER as its issuer, as the browser's sign-in
 * checks too.
 */
export async function oidcJwksUrl(
  settings: OidcSettings,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (settings.jwksUrl !== undefined) return settings.jwksUrl;
  const url = discoveryUrl(settings.issuer);
  const document = discoveryDocument.parse(
    await fetchJson(
      url,
      fetchImpl,
      'Check OIDC_ISSUER, or set OIDC_JWKS_URL to where this server reaches the provider’s keys.',
    ),
  );
  if (document.issuer !== settings.issuer) {
    throw new Error(
      `The discovery document at ${url} names the issuer ${document.issuer}, not ` +
        `${settings.issuer}. Set OIDC_ISSUER to exactly ${document.issuer}.`,
    );
  }
  return document.jwks_uri;
}

/**
 * The provider's public signing keys, for setup to publish as part of the environment's JWKS.
 * Encryption keys and symmetric keys are left out: Permit verifies signatures with public keys
 * only.
 */
export async function fetchSigningKeys(
  settings: OidcSettings,
  fetchImpl: typeof fetch = fetch,
): Promise<JsonWebKey[]> {
  const url = await oidcJwksUrl(settings, fetchImpl);
  const { keys } = jwks.parse(
    await fetchJson(url, fetchImpl, 'Check OIDC_JWKS_URL, or OIDC_ISSUER without it.'),
  );
  const signingKeys = keys.filter(({ kty, use }) => kty !== 'oct' && use !== 'enc');
  if (signingKeys.length === 0) throw new Error(`The JWKS at ${url} has no public signing key`);
  return signingKeys;
}

/** The ID token claims the app reads: the user key, and the profile Permit shows. */
const idTokenClaims = z.object({
  sub: z.string().min(1),
  email: z.string().optional(),
  given_name: z.string().optional(),
  family_name: z.string().optional(),
  name: z.string().optional(),
});
export type IdTokenClaims = z.infer<typeof idTokenClaims>;

const keySets = new Map<string, JWTVerifyGetKey>();

/** The provider's keys, fetched once per URL and refetched when a token names an unknown key. */
async function providerKeys(settings: OidcSettings): Promise<JWTVerifyGetKey> {
  const url = await oidcJwksUrl(settings);
  let keySet = keySets.get(url);
  if (keySet === undefined) {
    keySet = createRemoteJWKSet(new URL(url));
    keySets.set(url, keySet);
  }
  return keySet;
}

/**
 * Verifies an ID token the provider issued to this app: its signature with the provider's keys, its
 * issuer, its audience (the client ID) and its expiry. Throws when any of them is wrong.
 */
export async function verifyIdToken(token: string, settings: OidcSettings): Promise<IdTokenClaims> {
  const { payload } = await jwtVerify(token, await providerKeys(settings), {
    issuer: settings.issuer,
    audience: settings.clientId,
  });
  return idTokenClaims.parse(payload);
}

/** The bearer token of an `Authorization` header, if the request has one. */
export function bearerToken(request: Request): string | undefined {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1];
}
