import { afterEach, describe, expect, it, vi } from 'vitest';
import { DELETE, POST } from '@/app/api/auth/session/route';
import { generateSigningKey, signUserJwt } from '@/lib/jwt';
import { fakeIdp } from '@/test/fake-idp';
import { useTemporarySigningKey } from '@/test/signing-key';

const post = (authorization?: string, origin = 'http://app.test') =>
  POST(
    new Request(`${origin}/api/auth/session`, {
      method: 'POST',
      headers: authorization === undefined ? {} : { authorization },
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env['OIDC_ISSUER'];
  delete process.env['OIDC_CLIENT_ID'];
});

describe('POST /api/auth/session', () => {
  it("keeps a demo user's JWT in a cookie that scripts and other sites can't use", async () => {
    const { key } = await useTemporarySigningKey();
    const token = await signUserJwt(key, 'bob@example.com');
    const response = await post(`Bearer ${token}`);
    expect(response.status).toBe(204);
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`elements-demo-session=${token};`);
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).not.toContain('Secure');
  });

  it('keeps the cookie to HTTPS when the app is on HTTPS', async () => {
    const { key } = await useTemporarySigningKey();
    const token = await signUserJwt(key, 'bob@example.com');
    const response = await post(`Bearer ${token}`, 'https://app.test');
    expect(response.headers.get('set-cookie')).toContain('Secure');
  });

  it('takes the ID token of a user signed in with OIDC, and none for another app', async () => {
    const idp = await fakeIdp({ issuer: 'https://session-route.test/' });
    vi.stubGlobal('fetch', idp.fetch);
    process.env['OIDC_ISSUER'] = idp.issuer;
    process.env['OIDC_CLIENT_ID'] = idp.clientId;
    const token = await idp.idToken();
    const response = await post(`Bearer ${token}`);
    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toContain(token);

    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refused = await post(`Bearer ${await idp.idToken({ aud: 'another-app' })}`);
    expect(refused.status).toBe(401);
    expect(refused.headers.get('set-cookie')).toBeNull();
    log.mockRestore();
  });

  it('refuses a request with no JWT, or one the app did not sign, and sets no cookie', async () => {
    await useTemporarySigningKey();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const forged = await signUserJwt(await generateSigningKey(), 'alice@example.com');
    for (const response of [await post(), await post('Bearer x'), await post(`Bearer ${forged}`)]) {
      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toBeNull();
    }
    log.mockRestore();
  });
});

describe('DELETE /api/auth/session', () => {
  it('deletes the cookie', () => {
    const response = DELETE();
    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toMatch(
      /^elements-demo-session=;.*Expires=Thu, 01 Jan 1970/,
    );
  });
});
