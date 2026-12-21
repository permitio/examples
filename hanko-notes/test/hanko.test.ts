import { generateKeyPair, SignJWT } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import { GET } from '@/app/api/notes/route';
import { verifySessionToken } from '@/lib/hanko';
import { sessionToken } from '#test/hanko-fake';
import { body, request } from '#test/http';

// A port nothing listens on: fetching Hanko's keys from it fails.
const UNREACHABLE = 'http://127.0.0.1:9';

afterEach(() => {
  delete process.env['HANKO_SERVER_API_URL'];
});

describe('verifySessionToken', () => {
  it("returns the token's subject and primary email", async () => {
    const token = await sessionToken('user-1', { email: 'one@example.com' });
    expect(await verifySessionToken(token)).toEqual({ id: 'user-1', email: 'one@example.com' });
  });

  it('returns null for a missing or empty token', async () => {
    expect(await verifySessionToken(undefined)).toBeNull();
    expect(await verifySessionToken('')).toBeNull();
  });

  it('returns null for a token that is not a JWT', async () => {
    expect(await verifySessionToken('not-a-token')).toBeNull();
  });

  it('returns null for an expired token', async () => {
    expect(await verifySessionToken(await sessionToken('user-1', { expiresIn: '-1m' }))).toBeNull();
  });

  it("returns null for a token signed with a key that isn't Hanko's", async () => {
    const { privateKey } = await generateKeyPair('RS256');
    expect(await verifySessionToken(await sessionToken('user-1', { key: privateKey }))).toBeNull();
  });

  it('returns null for a token without a subject', async () => {
    const { privateKey } = await generateKeyPair('RS256');
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setExpirationTime('1h')
      .sign(privateKey);
    expect(await verifySessionToken(token)).toBeNull();
  });

  it('throws when the keys come from HANKO_SERVER_API_URL and it is unreachable', async () => {
    process.env['HANKO_SERVER_API_URL'] = UNREACHABLE;
    await expect(verifySessionToken(await sessionToken('user-1'))).rejects.toThrow();
  });
});

describe('the API without Hanko', () => {
  it('answers 503 when Hanko cannot be reached to verify the session', async () => {
    process.env['HANKO_SERVER_API_URL'] = UNREACHABLE;
    const cookie = `hanko=${await sessionToken('user-1')}`;
    const response = await GET(request('/api/notes', { cookie }));
    expect(response.status).toBe(503);
    expect(await body(response)).toMatchObject({ error: 'HankoUnavailable' });
  });
});
