import { describe, expect, test } from 'vitest';
import { buildApp } from '#src/app';
import type { PermitChecker } from '#src/plugins/authorize';
import { createPermitMiddleware } from '#src/plugins/authorize';

/** An app whose checks always allow, recording the user of each. */
function recordingApp() {
  const users: string[] = [];
  const permit: PermitChecker = {
    check: async (user) => {
      users.push(typeof user === 'string' ? user : user.key);
      return true;
    },
  };
  return { app: buildApp(createPermitMiddleware(permit), { logger: false }), users };
}

describe('the authentication plugin', () => {
  test('the user header names the user Permit is asked about', async () => {
    const { app, users } = recordingApp();
    const res = await app.inject({
      method: 'POST',
      url: '/comment',
      headers: { user: ' commenter@permit-blog.app ' },
    });
    expect(res.statusCode).toBe(200);
    expect(users).toEqual(['commenter@permit-blog.app']);
  });

  test.each([undefined, '', '   '])(
    'a user header of %j is a 401 that never reaches Permit',
    async (user) => {
      const { app, users } = recordingApp();
      const res = await app.inject({
        method: 'POST',
        url: '/comment',
        ...(user === undefined ? {} : { headers: { user } }),
      });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'Unauthorized' });
      expect(users).toEqual([]);
    },
  );

  test('the public reads need no user', async () => {
    const { app } = recordingApp();
    const res = await app.inject({ method: 'GET', url: '/comment' });
    expect(res.statusCode).toBe(200);
  });
});
