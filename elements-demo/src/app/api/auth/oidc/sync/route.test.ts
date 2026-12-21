import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeIdp } from '@/test/fake-idp';
import { fakeClient } from '@/test/fake-permit';

vi.mock('permitio', async (original) => ({
  ...(await original<typeof import('permitio')>()),
  Permit: (await import('@/test/fake-permit')).FakePermit,
}));

const { POST } = await import('@/app/api/auth/oidc/sync/route');
const idp = await fakeIdp({ issuer: 'https://sync-route.test/' });
const { users } = fakeClient.api;

const post = (authorization?: string) =>
  POST(
    new Request('http://app.test/api/auth/oidc/sync', {
      method: 'POST',
      headers: authorization === undefined ? {} : { authorization },
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', idp.fetch);
  process.env['OIDC_ISSUER'] = idp.issuer;
  process.env['OIDC_CLIENT_ID'] = idp.clientId;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env['OIDC_ISSUER'];
  delete process.env['OIDC_CLIENT_ID'];
});

describe('POST /api/auth/oidc/sync', () => {
  it('syncs the user of a valid ID token to Permit', async () => {
    users.getAssignedRoles.mockResolvedValue([]);
    const response = await post(`Bearer ${await idp.idToken({ sub: 'kc-user-1' })}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ key: 'kc-user-1', roles: ['viewer'] });
    expect(users.sync).toHaveBeenCalledWith(expect.objectContaining({ key: 'kc-user-1' }));
  });

  it('refuses a request with no token, or a token the provider did not issue to the app', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await post()).status).toBe(401);
    expect((await post(`Bearer ${await idp.idToken({ aud: 'another-app' })}`)).status).toBe(401);
    expect((await post('Bearer not-a-jwt')).status).toBe(401);
    expect(users.sync).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('answers 404 when OIDC sign-in is not configured', async () => {
    delete process.env['OIDC_ISSUER'];
    delete process.env['OIDC_CLIENT_ID'];
    expect((await post(`Bearer ${await idp.idToken()}`)).status).toBe(404);
  });

  it('answers 502 when Permit does not take the user', async () => {
    users.sync.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await post(`Bearer ${await idp.idToken()}`);
    expect(response.status).toBe(502);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
    log.mockRestore();
  });
});
