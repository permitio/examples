/**
 * A stand-in for Hanko's API: an HTTP server on a free port that serves a JSON Web Key Set, and
 * `sessionToken`, which signs tokens shaped like Hanko's with its private key. The app fetches the
 * keys over HTTP as it does from Hanko, so the token verification itself is not mocked.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';

let privateKey: CryptoKey | undefined;

/** Starts the fake and points HANKO_API_URL at it. Resolves to a function that stops it. */
export async function startFakeHanko(): Promise<() => Promise<void>> {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'test-key', alg: 'RS256' }] };
  const server = createServer((request, response) => {
    if (request.url === '/.well-known/jwks.json') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(jwks));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  process.env['HANKO_API_URL'] = `http://127.0.0.1:${port}`;
  return () =>
    new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
}

/** A session token for `userId`, signed like Hanko's, with the user's email in its claims. */
export async function sessionToken(
  userId: string,
  options: { email?: string; expiresIn?: string; key?: CryptoKey } = {},
): Promise<string> {
  const key = options.key ?? privateKey;
  if (key === undefined) throw new Error('The fake Hanko is not running.');
  const email = options.email ?? `${userId}@example.com`;
  return new SignJWT({
    email: { address: email, is_primary: true, is_verified: true },
    session_id: `session-${userId}`,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '1h')
    .sign(key);
}
