import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeIdp } from '@/test/fake-idp';
import { fakeClient } from '@/test/fake-permit';

vi.mock('permitio', async (original) => ({
  ...(await original<typeof import('permitio')>()),
  Permit: (await import('@/test/fake-permit')).FakePermit,
}));

const { GET } = await import('@/app/api/permissions/route');
const idp = await fakeIdp({ issuer: 'https://permissions-route.test/' });

const get = (query: Record<string, string>) =>
  GET(new Request(`http://app.test/api/permissions?${new URLSearchParams(query).toString()}`));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/permissions', () => {
  it("answers the PDP's allows and denies for a demo user", async () => {
    fakeClient.bulkCheck.mockResolvedValue([true, false, false]);
    const response = await get({ user: 'carol@example.com', tenant: 'default' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: 'carol@example.com',
      permissions: { read: true, update: false, delete: false },
    });
  });

  it('refuses a user who is not a demo user, without asking the PDP', async () => {
    const tenant = 'default';
    expect((await get({ user: 'mallory@example.com', tenant })).status).toBe(400);
    expect((await get({ tenant })).status).toBe(400);
    expect(fakeClient.bulkCheck).not.toHaveBeenCalled();
  });

  it('asks about the tenant that the query names, and refuses one that does not exist', async () => {
    fakeClient.bulkCheck.mockResolvedValue([true, true, true]);
    const user = 'bob@example.com';
    await get({ user, tenant: 'east' });
    const [checks] = fakeClient.bulkCheck.mock.calls[0] ?? [];
    expect(checks).toContainEqual(
      expect.objectContaining({ resource: { type: 'document', tenant: 'east' } }),
    );
    expect((await get({ user, tenant: 'west' })).status).toBe(400);
    expect((await get({ user })).status).toBe(400);
    expect(fakeClient.bulkCheck).toHaveBeenCalledOnce();
  });

  it('answers 502 when the PDP does not answer', async () => {
    fakeClient.bulkCheck.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await get({ user: 'alice@example.com', tenant: 'default' });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'The PDP did not answer' });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
    log.mockRestore();
  });
});

describe('GET /api/permissions for a user signed in with OIDC', () => {
  const getAs = (authorization: string) =>
    GET(
      new Request('http://app.test/api/permissions?tenant=default', { headers: { authorization } }),
    );

  beforeEach(() => {
    vi.stubGlobal('fetch', idp.fetch);
    process.env['OIDC_ISSUER'] = idp.issuer;
    process.env['OIDC_CLIENT_ID'] = idp.clientId;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env['OIDC_ISSUER'];
    delete process.env['OIDC_CLIENT_ID'];
  });

  it("checks the ID token's subject", async () => {
    fakeClient.bulkCheck.mockResolvedValue([true, false, false]);
    const response = await getAs(`Bearer ${await idp.idToken({ sub: 'kc-user-1' })}`);
    expect(await response.json()).toEqual({
      user: 'kc-user-1',
      permissions: { read: true, update: false, delete: false },
    });
    expect(fakeClient.bulkCheck).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ user: 'kc-user-1' })]),
    );
  });

  it('refuses an ID token the provider did not issue to the app, without asking the PDP', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await getAs(`Bearer ${await idp.idToken({ aud: 'another-app' })}`);
    expect(response.status).toBe(401);
    expect(fakeClient.bulkCheck).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('answers 404 to a bearer token when OIDC sign-in is not configured', async () => {
    delete process.env['OIDC_ISSUER'];
    delete process.env['OIDC_CLIENT_ID'];
    expect((await getAs(`Bearer ${await idp.idToken()}`)).status).toBe(404);
  });
});
