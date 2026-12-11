import { FetchError, JwksValidationError, NonRetryableFetchError } from 'aws-jwt-verify/error';
import { SimpleFetcher } from 'aws-jwt-verify/https';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthError, authenticate, bearerToken, createVerifiers, type Verifier } from '#src/auth';
import {
  accessToken,
  CLIENT_ID,
  idToken,
  ISSUER,
  JWKS,
  SUB,
  testVerifiers,
  USER_POOL_ID,
} from '#test/tokens';

describe('bearerToken', () => {
  it.each([
    ['Bearer abc.def.ghi', 'abc.def.ghi'],
    ['bearer abc', 'abc'],
    ['  Bearer   abc  ', 'abc'],
  ])('reads %j', (header, token) => {
    expect(bearerToken(header)).toBe(token);
  });

  it.each([undefined, '', 'Bearer', 'Bearer a b', 'Basic abc', 'abc'])(
    'refuses %j with a 401',
    (header) => {
      expect(() => bearerToken(header)).toThrow(
        expect.objectContaining({ name: 'AuthError', status: 401 }),
      );
    },
  );
});

describe('authenticate', () => {
  const failing = (err: unknown) => ({ verify: () => Promise.reject(err) });

  it('returns the verified payload', async () => {
    const payload = await authenticate(testVerifiers().access, `Bearer ${accessToken()}`);
    expect(payload.sub).toBe(SUB);
  });

  it.each([
    ['the JWKS cannot be fetched', new FetchError('https://cognito/jwks', 'ECONNRESET')],
    ['the JWKS is malformed', new JwksValidationError('JWKS does not have keys')],
  ])('answers 502 when %s', async (_why, err) => {
    const result = authenticate(failing(err), 'Bearer x');
    await expect(result).rejects.toBeInstanceOf(AuthError);
    await expect(result).rejects.toMatchObject({ status: 502 });
  });

  it('passes on errors that are not about the token', async () => {
    const bug = new TypeError('a bug');
    await expect(authenticate(failing(bug), 'Bearer x')).rejects.toBe(bug);
  });
});

describe('createVerifiers', () => {
  const config = { userPoolId: USER_POOL_ID, clientId: CLIENT_ID, domain: 'https://unused' };
  const jwksUri = `${ISSUER}/.well-known/jwks.json`;

  // The network boundary: aws-jwt-verify fetches the user pool's JWKS through SimpleFetcher.
  function serveJwks(answer: () => Promise<ArrayBuffer>) {
    return vi.spyOn(SimpleFetcher.prototype, 'fetch').mockImplementation(answer);
  }
  const jwksBody = async () => new TextEncoder().encode(JSON.stringify(JWKS)).buffer;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetches the user pool's JWKS from Cognito once, then verifies both kinds of token", async () => {
    const fetch = serveJwks(jwksBody);
    const verifiers = createVerifiers(config);
    expect((await authenticate(verifiers.access, `Bearer ${accessToken()}`)).sub).toBe(SUB);
    expect((await authenticate(verifiers.access, `Bearer ${accessToken()}`)).sub).toBe(SUB);
    expect((await authenticate(verifiers.id, `Bearer ${idToken()}`)).sub).toBe(SUB);
    expect(fetch.mock.calls.map(([uri]) => uri)).toEqual([jwksUri, jwksUri]);
  });

  it.each([
    ['an ID token for the API', 'access', idToken],
    ['an access token for the sync', 'id', accessToken],
  ] as const)('refuses %s with a 401', async (_what, use, token) => {
    serveJwks(jwksBody);
    const verifier: Verifier<unknown> = createVerifiers(config)[use];
    const result = authenticate(verifier, `Bearer ${token()}`);
    await expect(result).rejects.toMatchObject({ name: 'AuthError', status: 401 });
    await expect(result).rejects.toThrow(/Token use not allowed/);
  });

  it('answers 502 when the JWKS URL answers 404, as it does for a user pool ID that is wrong', async () => {
    serveJwks(() =>
      Promise.reject(new NonRetryableFetchError(jwksUri, 'Status code is 404, expected 200')),
    );
    const result = authenticate(createVerifiers(config).access, `Bearer ${accessToken()}`);
    await expect(result).rejects.toMatchObject({ name: 'AuthError', status: 502 });
    await expect(result).rejects.toThrow(/signing keys.*404/);
  });
});
