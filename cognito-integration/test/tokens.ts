import { createSign, generateKeyPairSync, type JsonWebKey } from 'node:crypto';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { Jwk } from 'aws-jwt-verify/jwk';
import type { TokenVerifiers } from '#src/auth';

/**
 * Cognito-shaped tokens signed with a key made for the tests. The verifiers are the app's real
 * ones, given this key's JWKS up front, so nothing is fetched from AWS.
 */
export const USER_POOL_ID = 'us-east-1_TestPool1';
export const CLIENT_ID = 'test-client-id';
export const ISSUER = `https://cognito-idp.us-east-1.amazonaws.com/${USER_POOL_ID}`;
export const SUB = '1a2b3c4d-0000-4000-8000-000000000001';
export const EMAIL = 'user@example.com';

const KID = 'test-key';

function newKey() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const exported: JsonWebKey = publicKey.export({ format: 'jwk' });
  const jwk = { ...exported, kid: KID, alg: 'RS256', use: 'sig' } as Jwk;
  return { privateKey, jwk };
}

const key = newKey();
/** The user pool's JWKS: what Cognito serves at `<ISSUER>/.well-known/jwks.json`. */
export const JWKS = { keys: [key.jwk] };
/** Another key with the same `kid`: tokens it signs have a signature that does not verify. */
const otherKey = newKey();

const base64Url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

export interface SignOptions {
  /** Signs with a key the verifiers do not know. */
  forged?: boolean;
  header?: Record<string, unknown>;
}

export function sign(payload: Record<string, unknown>, options: SignOptions = {}): string {
  const header = { alg: 'RS256', kid: KID, ...options.header };
  const data = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
  const signer = createSign('RSA-SHA256').update(data);
  const signature = signer.sign(options.forged ? otherKey.privateKey : key.privateKey);
  return `${data}.${base64Url(signature)}`;
}

const now = () => Math.floor(Date.now() / 1000);

export function accessToken(claims: Record<string, unknown> = {}, options?: SignOptions): string {
  return sign(
    {
      sub: SUB,
      iss: ISSUER,
      client_id: CLIENT_ID,
      token_use: 'access',
      scope: 'openid email',
      username: SUB,
      iat: now(),
      exp: now() + 3600,
      ...claims,
    },
    options,
  );
}

export function idToken(claims: Record<string, unknown> = {}, options?: SignOptions): string {
  return sign(
    {
      sub: SUB,
      iss: ISSUER,
      aud: CLIENT_ID,
      token_use: 'id',
      email: EMAIL,
      'cognito:username': SUB,
      iat: now(),
      exp: now() + 3600,
      ...claims,
    },
    options,
  );
}

/** The app's verifiers for the test user pool, with the test key's JWKS already cached. */
export function testVerifiers(): TokenVerifiers {
  const access = CognitoJwtVerifier.create({
    userPoolId: USER_POOL_ID,
    clientId: CLIENT_ID,
    tokenUse: 'access',
  });
  const id = CognitoJwtVerifier.create({
    userPoolId: USER_POOL_ID,
    clientId: CLIENT_ID,
    tokenUse: 'id',
  });
  access.cacheJwks(JWKS);
  id.cacheJwks(JWKS);
  return { access, id };
}
