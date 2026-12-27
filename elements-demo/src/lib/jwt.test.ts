import { createPrivateKey } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createLocalJWKSet, jwtVerify, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  ensureSigningKey,
  generateSigningKey,
  publicJwks,
  readSigningKey,
  signUserJwt,
  verifyUserJwt,
} from '@/lib/jwt';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';
import { missingSigningKeyPath } from '@/test/signing-key';

describe('signUserJwt', () => {
  it('signs a JWT the public JWKS verifies, for the user, issuer and audience', async () => {
    const key = await generateSigningKey();
    const now = new Date('2026-12-11T10:00:00Z');
    const token = await signUserJwt(key, 'alice@example.com', now);
    const { payload, protectedHeader } = await jwtVerify(
      token,
      createLocalJWKSet(publicJwks(key) as Parameters<typeof createLocalJWKSet>[0]),
      { issuer: JWT_ISSUER, audience: JWT_AUDIENCE, currentDate: now },
    );
    expect(protectedHeader).toEqual({ alg: 'RS256', typ: 'JWT', kid: key.kid });
    expect(payload).toEqual({
      sub: 'alice@example.com',
      email: 'alice@example.com',
      email_verified: true,
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
      iat: now.getTime() / 1000,
      exp: now.getTime() / 1000 + 3600,
    });
  });

  it('does not verify with another key', async () => {
    const token = await signUserJwt(await generateSigningKey(), 'alice@example.com');
    const other = publicJwks(await generateSigningKey());
    const otherWithSameKid = { keys: other.keys.map((k) => ({ ...k, kid: 'x' })) };
    await expect(
      jwtVerify(
        token,
        createLocalJWKSet(otherWithSameKid as Parameters<typeof createLocalJWKSet>[0]),
      ),
    ).rejects.toThrow();
  });
});

describe('verifyUserJwt', () => {
  it('returns the user of a JWT the key signed', async () => {
    const key = await generateSigningKey();
    const token = await signUserJwt(key, 'alice@example.com');
    await expect(verifyUserJwt(key, token)).resolves.toBe('alice@example.com');
  });

  it('refuses an expired JWT, another key, and another issuer or audience', async () => {
    const key = await generateSigningKey();
    const expired = await signUserJwt(key, 'alice@example.com', new Date('2020-01-01T00:00:00Z'));
    const forged = await signUserJwt(
      { ...(await generateSigningKey()), kid: key.kid },
      'alice@example.com',
    );
    const signed = (issuer: string, audience: string) =>
      new SignJWT({ sub: 'alice@example.com', iss: issuer, aud: audience })
        .setProtectedHeader({ alg: 'RS256', kid: key.kid })
        .setExpirationTime('5m')
        .sign(createPrivateKey({ key: key.privateJwk, format: 'jwk' }));
    await expect(verifyUserJwt(key, await signed(JWT_ISSUER, JWT_AUDIENCE))).resolves.toBe(
      'alice@example.com',
    );
    for (const token of [
      expired,
      forged,
      await signed('https://another.test/', JWT_AUDIENCE),
      await signed(JWT_ISSUER, 'another-app'),
      'not-a-jwt',
    ]) {
      await expect(verifyUserJwt(key, token)).rejects.toThrow();
    }
  });
});

describe('publicJwks', () => {
  it('holds only the public members of the key', async () => {
    const key = await generateSigningKey();
    const [jwk] = publicJwks(key).keys;
    expect(Object.keys(jwk ?? {}).toSorted()).toEqual(['alg', 'e', 'kid', 'kty', 'n', 'use']);
    expect(jwk).toMatchObject({ kty: 'RSA', kid: key.kid, alg: 'RS256', use: 'sig' });
  });
});

describe('ensureSigningKey', () => {
  it('creates a key readable by its owner only, and keeps it on the next run', async () => {
    const path = missingSigningKeyPath();
    const first = await ensureSigningKey(path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const second = await ensureSigningKey(path);
    expect(second).toEqual(first);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(first);
  });
});

describe('readSigningKey', () => {
  it('says to run setup when there is no key', () => {
    expect(() => readSigningKey(missingSigningKeyPath())).toThrow('Run setup first');
  });

  it('refuses a file that holds no RSA private key', async () => {
    const path = missingSigningKeyPath().replace('/missing', '');
    writeFileSync(path, JSON.stringify({ kid: 'k', privateJwk: { kty: 'RSA' } }));
    expect(() => readSigningKey(path)).toThrow();
  });
});
