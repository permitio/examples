import { describe, expect, it } from 'vitest';
import { generateSigningKey, signUserJwt } from '@/lib/jwt';
import { viewJwt } from '@/lib/jwt-view';

describe('viewJwt', () => {
  it("shows a JWT's header and claims", async () => {
    const key = await generateSigningKey();
    const view = viewJwt(await signUserJwt(key, 'bob@example.com'));
    expect(view?.header).toEqual({ alg: 'RS256', typ: 'JWT', kid: key.kid });
    expect(view?.claims['sub']).toBe('bob@example.com');
  });

  it('answers undefined for something that is not a JWT', () => {
    expect(viewJwt('not-a-jwt')).toBeUndefined();
    expect(viewJwt('')).toBeUndefined();
  });
});
