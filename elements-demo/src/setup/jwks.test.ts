import { describe, expect, it, vi } from 'vitest';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';
import {
  appJwksConfig,
  jwksRequest,
  publishJwks,
  replacedJwks,
  withOidcProvider,
} from '@/setup/jwks';
import { fakeRestClient } from '@/test/fake-rest';

const scope = { project: 'p1', environment: 'e1' };
const ours = { kty: 'RSA', kid: 'ours', n: 'n', e: 'AQAB' };
const theirs = { kty: 'RSA', kid: 'idp-key', n: 'n2', e: 'AQAB', use: 'sig' };
const provider = { issuer: 'https://tenant.us.auth0.com/', clientId: 'client-1', keys: [theirs] };

describe('jwksRequest', () => {
  it("sets the app's key with its issuer and audience pinned", () => {
    expect(jwksRequest(scope, appJwksConfig({ keys: [ours] }))).toEqual({
      method: 'PATCH',
      path: '/v2/projects/p1/envs/e1',
      body: { jwks: { jwks: { keys: [ours] }, issuer: JWT_ISSUER, audience: JWT_AUDIENCE } },
    });
  });

  it("adds an OIDC provider's keys, and pins its issuer and the app's client ID too", () => {
    const config = withOidcProvider(appJwksConfig({ keys: [ours] }), provider);
    expect(jwksRequest(scope, config).body).toEqual({
      jwks: {
        jwks: { keys: [ours, theirs] },
        issuer: [JWT_ISSUER, 'https://tenant.us.auth0.com/'],
        audience: [JWT_AUDIENCE, 'client-1'],
      },
    });
  });
});

describe('replacedJwks', () => {
  it('finds nothing to replace without a JWKS config, or with only the keys we publish', () => {
    expect(replacedJwks({ jwks: null }, ['ours'])).toEqual([]);
    expect(replacedJwks({}, ['ours'])).toEqual([]);
    expect(replacedJwks({ jwks: { jwks: { keys: [{ kid: 'ours' }] } } }, ['ours'])).toEqual([]);
    expect(
      replacedJwks({ jwks: { jwks: { keys: [{ kid: 'ours' }, { kid: 'idp-key' }] } } }, [
        'ours',
        'idp-key',
      ]),
    ).toEqual([]);
  });

  it('names a JWKS URL and keys that are not ours', () => {
    expect(
      replacedJwks(
        { jwks: { url: 'https://idp.test/jwks', jwks: { keys: [{ kid: 'theirs' }, {}] } } },
        ['ours'],
      ),
    ).toEqual(['the JWKS URL https://idp.test/jwks', 'the key theirs', 'the key (no kid)']);
  });
});

describe('publishJwks', () => {
  it('reads the environment, warns about the config it replaces, then updates it', async () => {
    const { client, sent } = fakeRestClient(({ method }) =>
      method === 'GET'
        ? { status: 200, body: { jwks: { jwks: { keys: [{ kid: 'theirs' }] } } } }
        : { status: 200, body: {} },
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await publishJwks(client, scope, appJwksConfig({ keys: [ours] }));
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /v2/projects/p1/envs/e1',
      'PATCH /v2/projects/p1/envs/e1',
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the key theirs'));
    warn.mockRestore();
  });

  it("stays quiet when the config already holds our key and the provider's", async () => {
    const { client } = fakeRestClient(() => ({
      status: 200,
      body: { jwks: { jwks: { keys: [{ kid: 'ours' }, { kid: 'idp-key' }] } } },
    }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await publishJwks(client, scope, withOidcProvider(appJwksConfig({ keys: [ours] }), provider));
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
