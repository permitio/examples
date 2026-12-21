import { generateKeyPair } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bearerToken,
  discoveryUrl,
  fetchSigningKeys,
  oidcJwksUrl,
  verifyIdToken,
} from '@/lib/oidc-server';
import { fakeIdp } from '@/test/fake-idp';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('discoveryUrl', () => {
  it('puts the discovery document under the issuer, with or without a trailing slash', () => {
    expect(discoveryUrl('https://tenant.us.auth0.com/')).toBe(
      'https://tenant.us.auth0.com/.well-known/openid-configuration',
    );
    expect(discoveryUrl('http://localhost:8080/realms/demo')).toBe(
      'http://localhost:8080/realms/demo/.well-known/openid-configuration',
    );
  });
});

describe('oidcJwksUrl', () => {
  it("reads the jwks_uri of the issuer's discovery document", async () => {
    const idp = await fakeIdp();
    const settings = { issuer: idp.issuer, clientId: idp.clientId, jwksUrl: undefined };
    expect(await oidcJwksUrl(settings, idp.fetch)).toBe('https://idp.test/jwks');
  });

  it('takes OIDC_JWKS_URL as it is, without discovery', async () => {
    const idp = await fakeIdp();
    const settings = { issuer: idp.issuer, clientId: idp.clientId, jwksUrl: 'http://kc:8080/c' };
    expect(await oidcJwksUrl(settings, idp.fetch)).toBe('http://kc:8080/c');
    expect(idp.requests).toEqual([]);
  });

  it('says which issuer to set when the discovery document names another one', async () => {
    // An Auth0 issuer ends in '/': without it, the document is found but names another issuer.
    const idp = await fakeIdp({ issuer: 'https://idp.test/' });
    const settings = { issuer: 'https://idp.test', clientId: 'client-1', jwksUrl: undefined };
    await expect(oidcJwksUrl(settings, idp.fetch)).rejects.toThrow(
      'Set OIDC_ISSUER to exactly https://idp.test/',
    );
  });

  it('names the URL and the fix when the provider cannot be reached', async () => {
    const unreachable = () => Promise.reject(new Error('getaddrinfo ENOTFOUND idp.test'));
    const settings = { issuer: 'https://idp.test/', clientId: 'c', jwksUrl: undefined };
    await expect(oidcJwksUrl(settings, unreachable as typeof fetch)).rejects.toThrow(
      /Could not reach https:\/\/idp\.test\/\.well-known\/openid-configuration: .*ENOTFOUND.*OIDC_JWKS_URL/,
    );
  });
});

describe('fetchSigningKeys', () => {
  it("returns the provider's public signing keys, without encryption or symmetric keys", async () => {
    const idp = await fakeIdp();
    const keys = [idp.publicJwk, { ...idp.publicJwk, kid: 'enc', use: 'enc' }, { kty: 'oct' }];
    const fetchKeys = (() => Promise.resolve(Response.json({ keys }))) as typeof fetch;
    const settings = { issuer: idp.issuer, clientId: idp.clientId, jwksUrl: 'https://idp.test/k' };
    expect(await fetchSigningKeys(settings, fetchKeys)).toEqual([idp.publicJwk]);
  });

  it('fails when the JWKS has no signing key, or the provider answers an error', async () => {
    const settings = { issuer: 'https://idp.test/', clientId: 'c', jwksUrl: 'https://idp.test/k' };
    const empty = (() => Promise.resolve(Response.json({ keys: [] }))) as typeof fetch;
    await expect(fetchSigningKeys(settings, empty)).rejects.toThrow('has no public signing key');
    const notFound = (() => Promise.resolve(new Response('', { status: 404 }))) as typeof fetch;
    await expect(fetchSigningKeys(settings, notFound)).rejects.toThrow('answered HTTP 404');
  });
});

describe('verifyIdToken', () => {
  // One provider for the block: the app keeps each JWKS URL's keys for the process.
  const provider = fakeIdp({ issuer: 'https://verify.test/' });

  async function setUp() {
    const idp = await provider;
    vi.stubGlobal('fetch', idp.fetch);
    const settings = { issuer: idp.issuer, clientId: idp.clientId, jwksUrl: undefined };
    return { idp, settings };
  }

  it('returns the claims of an ID token the provider issued to the app', async () => {
    const { idp, settings } = await setUp();
    const token = await idp.idToken({ given_name: 'Dana', family_name: 'Scully' });
    expect(await verifyIdToken(token, settings)).toMatchObject({
      sub: 'user-1',
      email: 'dana@example.com',
      given_name: 'Dana',
      family_name: 'Scully',
    });
  });

  it('refuses a token for another audience, from another issuer, or expired', async () => {
    const { idp, settings } = await setUp();
    await expect(verifyIdToken(await idp.idToken({ aud: 'other-app' }), settings)).rejects.toThrow(
      /aud/,
    );
    await expect(
      verifyIdToken(await idp.idToken({ iss: 'https://evil.test/' }), settings),
    ).rejects.toThrow(/iss/);
    const expired = await idp.idToken({ exp: Math.floor(Date.now() / 1000) - 60 });
    await expect(verifyIdToken(expired, settings)).rejects.toThrow(/exp/);
  });

  it('refuses a token signed with a key that is not the provider’s', async () => {
    const { idp, settings } = await setUp();
    const { privateKey } = await generateKeyPair('RS256');
    await expect(verifyIdToken(await idp.idToken({}, privateKey), settings)).rejects.toThrow(
      /signature/,
    );
  });
});

describe('bearerToken', () => {
  it('reads a bearer token, and nothing else', () => {
    const request = (authorization?: string) =>
      new Request('http://app.test/', {
        headers: authorization === undefined ? {} : { authorization },
      });
    expect(bearerToken(request('Bearer abc.def.ghi'))).toBe('abc.def.ghi');
    expect(bearerToken(request('bearer abc'))).toBe('abc');
    expect(bearerToken(request('Basic abc'))).toBeUndefined();
    expect(bearerToken(request())).toBeUndefined();
  });
});
