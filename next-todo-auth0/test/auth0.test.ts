import type { SessionData } from '@auth0/nextjs-auth0/types';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { sessionCookie } from '#test/http';
import { keepRolesClaim } from '@/lib/auth0';
import { ROLES_CLAIM } from '@/lib/config';
import { proxy } from '@/proxy';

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

describe('/auth/profile', () => {
  async function profile(cookie?: string) {
    const headers: Record<string, string> = cookie === undefined ? {} : { cookie };
    return proxy(new NextRequest('http://localhost:3000/auth/profile', { headers }));
  }

  it('answers 204 when signed out, so the browser logs no error on the signed-out page', async () => {
    const res = await profile();
    expect(res.status).toBe(204);
  });

  it('answers the session user, roles claim included, when signed in', async () => {
    const user = { sub: 'auth0|c', name: 'C', [ROLES_CLAIM]: ['viewer'] };
    const res = await profile(await sessionCookie(user));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(user);
  });
});
