import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  authorizeUrl,
  base64Url,
  codeChallenge,
  isTokens,
  logoutUrl,
  randomString,
  tokenRequest,
} from '#public/pkce';

const CLIENT = {
  domain: 'https://example-app.auth.us-east-1.amazoncognito.com',
  clientId: 'client-1',
  redirectUri: 'http://localhost:3000',
};

describe('base64Url', () => {
  it('uses the URL-safe alphabet without padding', () => {
    expect(base64Url(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe('-__-');
    expect(base64Url(new Uint8Array([1]))).toBe('AQ');
  });
});

describe('randomString', () => {
  it('is 43 URL-safe characters (32 bytes), different every time', () => {
    const a = randomString();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomString()).not.toBe(a);
  });
});

describe('codeChallenge', () => {
  it("is the verifier's SHA-256, base64url (RFC 7636 S256)", async () => {
    // The example from RFC 7636, appendix B.
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(await codeChallenge(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(await codeChallenge('x')).toBe(createHash('sha256').update('x').digest('base64url'));
  });
});

describe('authorizeUrl', () => {
  it("points at Cognito's authorize endpoint with the PKCE parameters, encoded", () => {
    const url = new URL(authorizeUrl(CLIENT, { state: 's+1', challenge: 'c' }));
    expect(url.origin + url.pathname).toBe(`${CLIENT.domain}/oauth2/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'client-1',
      redirect_uri: 'http://localhost:3000',
      scope: 'openid email',
      state: 's+1',
      code_challenge_method: 'S256',
      code_challenge: 'c',
    });
  });
});

describe('tokenRequest', () => {
  it('exchanges the code with the verifier and the same redirect URI', () => {
    const { url, body } = tokenRequest(CLIENT, { code: 'the-code', verifier: 'v' });
    expect(url).toBe(`${CLIENT.domain}/oauth2/token`);
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      client_id: 'client-1',
      code: 'the-code',
      code_verifier: 'v',
      redirect_uri: 'http://localhost:3000',
    });
  });
});

describe('logoutUrl', () => {
  it("returns to the app after Cognito's logout", () => {
    expect(logoutUrl(CLIENT)).toBe(
      `${CLIENT.domain}/logout?client_id=client-1&logout_uri=http%3A%2F%2Flocalhost%3A3000`,
    );
  });
});

describe('isTokens', () => {
  it('accepts a token response with an access token, an ID token and a lifetime', () => {
    expect(
      isTokens({ access_token: 'a', id_token: 'i', expires_in: 3600, token_type: 'Bearer' }),
    ).toBe(true);
  });

  it.each([
    null,
    'tokens',
    {},
    { access_token: 'a', expires_in: 3600 },
    { error: 'invalid_grant' },
  ])('refuses %j', (value) => {
    expect(isTokens(value)).toBe(false);
  });
});
