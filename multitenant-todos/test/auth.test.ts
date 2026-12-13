import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAuth0Authenticator, parseProfile, type Authenticator } from '#src/auth';

const AUDIENCE = 'https://todos.example.com';

let server: Server;
let baseUrl: string;
let key: CryptoKey;
let otherKey: CryptoKey;
let auth: Authenticator;

beforeAll(async () => {
  ({ privateKey: otherKey } = await generateKeyPair('RS256'));
  const signing = await generateKeyPair('RS256', { extractable: true });
  key = signing.privateKey;
  const jwk = { ...(await exportJWK(signing.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  server = createServer((req, res) => {
    if (req.url === '/.well-known/jwks.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    } else if (req.url === '/userinfo' && req.headers.authorization === 'Bearer good') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ email: 'a@example.com', email_verified: true, given_name: 'A' }));
    } else {
      res.writeHead(401).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  auth = createAuth0Authenticator({
    baseUrl,
    domain: baseUrl,
    clientId: 'client-id',
    audience: AUDIENCE,
  });
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

interface TokenOptions {
  signer?: CryptoKey;
  issuer?: string;
  audience?: string;
  expires?: string;
  subject?: string | null;
}

function token(options: TokenOptions = {}): Promise<string> {
  const jwt = new SignJWT({ scope: 'openid email' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(options.issuer ?? `${baseUrl}/`)
    .setAudience(options.audience ?? AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(options.expires ?? '5m');
  if (options.subject !== null) jwt.setSubject(options.subject ?? 'auth0|alice');
  return jwt.sign(options.signer ?? key);
}

describe('createAuth0Authenticator', () => {
  it("accepts the tenant's RS256 token for the API and answers its subject", async () => {
    expect(await auth.verify(await token())).toBe('auth0|alice');
  });

  it('refuses tokens signed by another key, for another API or issuer, or expired', async () => {
    await expect(auth.verify(await token({ signer: otherKey }))).rejects.toThrow();
    await expect(
      auth.verify(await token({ audience: 'https://other.example.com' })),
    ).rejects.toThrow();
    await expect(
      auth.verify(await token({ issuer: 'https://evil.example.com/' })),
    ).rejects.toThrow();
    await expect(auth.verify(await token({ expires: '-1m' }))).rejects.toThrow();
    await expect(auth.verify(await token({ subject: null }))).rejects.toThrow('no subject');
    await expect(auth.verify('not-a-jwt')).rejects.toThrow();
  });

  it('reads the profile from /userinfo', async () => {
    expect(await auth.profile('good')).toEqual({
      email: 'a@example.com',
      emailVerified: true,
      firstName: 'A',
      lastName: null,
    });
    await expect(auth.profile('bad')).rejects.toThrow('HTTP 401');
  });
});

describe('parseProfile', () => {
  it('needs an email, and treats anything but true as unverified', () => {
    expect(() => parseProfile({})).toThrow('no email');
    expect(() => parseProfile(null)).toThrow('no email');
    expect(parseProfile({ email: 'x@example.com', email_verified: 'true' }).emailVerified).toBe(
      false,
    );
  });
});
