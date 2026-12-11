import { describe, expect, it, vi } from 'vitest';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';
import { jwksRequest, publishJwks, replacedJwks } from '@/setup/jwks';
import { fakeRestClient } from '@/test/fake-rest';

const scope = { project: 'p1', environment: 'e1' };
const jwks = { keys: [{ kty: 'RSA', kid: 'ours', n: 'n', e: 'AQAB' }] };

describe('jwksRequest', () => {
  it("sets the environment's JWKS with the issuer and audience pinned", () => {
    expect(jwksRequest(scope, jwks)).toEqual({
      method: 'PATCH',
      path: '/v2/projects/p1/envs/e1',
      body: { jwks: { jwks, issuer: JWT_ISSUER, audience: JWT_AUDIENCE } },
    });
  });
});

describe('replacedJwks', () => {
  it('finds nothing to replace without a JWKS config, or with only our key', () => {
    expect(replacedJwks({ jwks: null }, 'ours')).toEqual([]);
    expect(replacedJwks({}, 'ours')).toEqual([]);
    expect(replacedJwks({ jwks: { jwks: { keys: [{ kid: 'ours' }] } } }, 'ours')).toEqual([]);
  });

  it('names a JWKS URL and keys that are not ours', () => {
    expect(
      replacedJwks(
        { jwks: { url: 'https://idp.test/jwks', jwks: { keys: [{ kid: 'theirs' }, {}] } } },
        'ours',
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
    await publishJwks(client, scope, jwks, 'ours');
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /v2/projects/p1/envs/e1',
      'PATCH /v2/projects/p1/envs/e1',
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the key theirs'));
    warn.mockRestore();
  });

  it('stays quiet when the config already holds our key', async () => {
    const { client } = fakeRestClient(() => ({
      status: 200,
      body: { jwks: { jwks: { keys: [{ kid: 'ours' }] } } },
    }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await publishJwks(client, scope, jwks, 'ours');
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
