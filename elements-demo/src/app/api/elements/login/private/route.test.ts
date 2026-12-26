import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signUserJwt } from '@/lib/jwt';
import { fakeClient } from '@/test/fake-permit';
import { useTemporarySigningKey } from '@/test/signing-key';

vi.mock('permitio', async (original) => ({
  ...(await original<typeof import('permitio')>()),
  Permit: (await import('@/test/fake-permit')).FakePermit,
}));

const { POST } = await import('@/app/api/elements/login/private/route');
const { loginAs } = fakeClient.elements;
const { key } = await useTemporarySigningKey();
const authorization = `Bearer ${await signUserJwt(key, 'bob@example.com')}`;

const post = (headers: Record<string, string>, body: unknown = { tenant: 'default' }) =>
  POST(
    new Request('http://app.test/api/elements/login/private', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  loginAs.mockReset().mockResolvedValue({
    token: 'one-time-token',
    redirect_url: 'https://permit.test/login?token=one-time-token',
    element_bearer_token: 'element-token',
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('POST /api/elements/login/private', () => {
  it("answers the element's token to the user of the bearer token", async () => {
    const response = await post({ authorization });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: 'element-token' });
    expect(loginAs).toHaveBeenCalledExactlyOnceWith({
      userId: 'bob@example.com',
      tenantId: 'default',
    });
  });

  it('answers 403 when Permit refuses the user, and gives no token', async () => {
    loginAs.mockResolvedValue({
      token: null,
      redirect_url: 'https://embed.test/error?error=User not found',
      error: 'User not found',
      error_code: 404,
    });
    const response = await post({ authorization });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'User not found' });
  });

  it('refuses a request with no JWT, another tenant, or no tenant', async () => {
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization }, { tenant: 'another' })).status).toBe(403);
    expect((await post({ authorization }, {})).status).toBe(400);
    expect(loginAs).not.toHaveBeenCalled();
  });
});
