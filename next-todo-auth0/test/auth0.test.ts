import type { SessionData } from '@auth0/nextjs-auth0/types';
import { describe, expect, it } from 'vitest';
import { keepRolesClaim } from '@/lib/auth0';
import { ROLES_CLAIM } from '@/lib/config';

function session(user: SessionData['user']): SessionData {
  return {
    user,
    tokenSet: { accessToken: 'at', expiresAt: 0 },
    internal: { sid: 'sid', createdAt: 0 },
  };
}

describe('keepRolesClaim', () => {
  it('keeps the profile claims and the roles claim, and drops the rest', async () => {
    const saved = await keepRolesClaim(
      session({
        sub: 'auth0|a',
        name: 'A',
        email: 'a@example.com',
        [ROLES_CLAIM]: ['admin'],
        'https://example.com/other': 'x',
      }),
    );
    expect(saved.user).toEqual({
      sub: 'auth0|a',
      name: 'A',
      email: 'a@example.com',
      [ROLES_CLAIM]: ['admin'],
    });
    expect(saved.tokenSet.accessToken).toBe('at');
  });

  it('leaves the roles claim out when the token has none', async () => {
    const saved = await keepRolesClaim(session({ sub: 'auth0|b' }));
    expect(saved.user).toEqual({ sub: 'auth0|b' });
  });
});
