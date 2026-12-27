import { createLocalJWKSet, jwtVerify } from 'jose';
import { describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/auth/jwt/route';
import { publicJwks, verifyUserJwt } from '@/lib/jwt';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';
import { missingSigningKeyPath, useTemporarySigningKey } from '@/test/signing-key';

const post = (body: string) =>
  POST(new Request('http://app.test/api/auth/jwt', { method: 'POST', body }));

describe('POST /api/auth/jwt', () => {
  it("signs a JWT for a demo user that the environment's JWKS verifies", async () => {
    const { key } = await useTemporarySigningKey();
    const response = await post(JSON.stringify({ user: 'carol@example.com' }));
    expect(response.status).toBe(200);
    const { token } = (await response.json()) as { token: string };
    const { payload } = await jwtVerify(
      token,
      createLocalJWKSet(publicJwks(key) as Parameters<typeof createLocalJWKSet>[0]),
      { issuer: JWT_ISSUER, audience: JWT_AUDIENCE },
    );
    expect(payload.sub).toBe('carol@example.com');
  });

  it('signs a JWT that has expired already for the user who shows that error', async () => {
    const { key } = await useTemporarySigningKey();
    const response = await post(JSON.stringify({ user: 'olivia@example.com' }));
    const { token } = (await response.json()) as { token: string };
    await expect(verifyUserJwt(key, token)).rejects.toThrow('"exp" claim timestamp check failed');
  });

  it('refuses a user who is not a demo user', async () => {
    await useTemporarySigningKey();
    const response = await post(JSON.stringify({ user: 'mallory@example.com' }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'mallory@example.com is not a demo user' });
  });

  it('refuses a body that is not JSON or has no user', async () => {
    expect((await post('not json')).status).toBe(400);
    expect((await post(JSON.stringify({ user: 7 }))).status).toBe(400);
  });

  it('answers 500 without details when setup has not created the key', async () => {
    process.env['JWT_SIGNING_KEY_PATH'] = missingSigningKeyPath();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await post(JSON.stringify({ user: 'alice@example.com' }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Could not sign the JWT. Check that setup ran.',
    });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Run setup first'));
    log.mockRestore();
  });
});
