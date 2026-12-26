import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateSigningKey, signUserJwt } from '@/lib/jwt';
import { fakeClient } from '@/test/fake-permit';
import { useTemporarySigningKey } from '@/test/signing-key';

vi.mock('permitio', async (original) => ({
  ...(await original<typeof import('permitio')>()),
  Permit: (await import('@/test/fake-permit')).FakePermit,
}));

const { GET, POST } = await import('@/app/api/elements/login/route');
const { loginAs } = fakeClient.elements;
const { key } = await useTemporarySigningKey();
const bobsJwt = await signUserJwt(key, 'bob@example.com');
const URL_AT_APP = 'http://app.test/api/elements/login';

const accepted = {
  token: 'one-time-token',
  redirect_url: 'https://permit.test/login?token=one-time-token',
};
// Permit answers a refused login with HTTP 200, no token, and the URL of its error page.
const refused = {
  token: null,
  redirect_url: 'https://embed.test/error?error=User not found',
  error: 'User not found',
  error_code: 404,
};

const get = (jwt?: string, query = '?tenant=default') =>
  GET(
    new NextRequest(`${URL_AT_APP}${query}`, {
      headers: jwt === undefined ? {} : { cookie: `elements-demo-session=${jwt}` },
    }),
  );
const post = (headers: Record<string, string>, body: unknown = { tenant: 'default' }) =>
  POST(new Request(URL_AT_APP, { method: 'POST', headers, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  loginAs.mockReset().mockResolvedValue(accepted);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('GET /api/elements/login, the cookie login', () => {
  it("asks Permit for a login for the session cookie's user, and redirects to it", async () => {
    const response = await get(bobsJwt);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(accepted.redirect_url);
    expect(loginAs).toHaveBeenCalledExactlyOnceWith({
      userId: 'bob@example.com',
      tenantId: 'default',
    });
  });

  it("redirects to Permit's error page, which tells the Elements SDK the reason", async () => {
    loginAs.mockResolvedValue(refused);
    const response = await get(bobsJwt);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://embed.test/error?error=User%20not%20found',
    );
  });

  it('answers 401 without a session, whatever header the request has', async () => {
    expect((await get()).status).toBe(401);
    const withHeader = new NextRequest(`${URL_AT_APP}?tenant=default`, {
      headers: { authorization: `Bearer ${bobsJwt}` },
    });
    expect((await GET(withHeader)).status).toBe(401);
    expect(loginAs).not.toHaveBeenCalled();
  });

  it('answers 400 without a tenant', async () => {
    expect((await get(bobsJwt, '')).status).toBe(400);
    expect(loginAs).not.toHaveBeenCalled();
  });
});

describe('POST /api/elements/login, the bearer and header logins', () => {
  it.each([
    ['bearer token', { authorization: `Bearer ${bobsJwt}` }],
    ['X-Demo-Session header', { 'x-demo-session': bobsJwt }],
  ])('answers the login URL to the user of the %s', async (_name, headers) => {
    const response = await post(headers);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: accepted.redirect_url });
    expect(loginAs).toHaveBeenCalledExactlyOnceWith({
      userId: 'bob@example.com',
      tenantId: 'default',
    });
  });

  it("answers Permit's error page when Permit refuses the user, and logs the reason", async () => {
    loginAs.mockResolvedValue(refused);
    const response = await post({ authorization: `Bearer ${bobsJwt}` });
    expect(await response.json()).toEqual({ url: refused.redirect_url });
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      '[api/elements/login] Permit refused the login: User not found',
    );
  });

  it('answers 401 without a JWT, with one the app did not sign, or an expired one', async () => {
    const forged = await signUserJwt(await generateSigningKey(), 'alice@example.com');
    const expired = await signUserJwt(key, 'bob@example.com', new Date('2020-01-01T00:00:00Z'));
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: `Bearer ${forged}` })).status).toBe(401);
    expect((await post({ 'x-demo-session': expired })).status).toBe(401);
    expect(loginAs).not.toHaveBeenCalled();
  });

  it('does not take the session cookie: only the cookie login does', async () => {
    const response = await post({ cookie: `elements-demo-session=${bobsJwt}` });
    expect(response.status).toBe(401);
  });

  it('logs the user in to another tenant of theirs', async () => {
    await post({ authorization: `Bearer ${bobsJwt}` }, { tenant: 'east' });
    expect(loginAs).toHaveBeenCalledExactlyOnceWith({
      userId: 'bob@example.com',
      tenantId: 'east',
    });
  });

  it('answers 403 for a tenant that is not of the user, without asking Permit', async () => {
    const authorization = `Bearer ${await signUserJwt(key, 'carol@example.com')}`;
    const response = await post({ authorization }, { tenant: 'east' });
    expect(response.status).toBe(403);
    expect(loginAs).not.toHaveBeenCalled();
  });

  it('answers 400 for a body without a tenant', async () => {
    expect((await post({ authorization: `Bearer ${bobsJwt}` }, {})).status).toBe(400);
    expect((await post({ authorization: `Bearer ${bobsJwt}` }, 'x')).status).toBe(400);
  });

  it('answers 502 when Permit does not answer', async () => {
    loginAs.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const response = await post({ authorization: `Bearer ${bobsJwt}` });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'Could not get an Elements login from Permit' });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });
});
