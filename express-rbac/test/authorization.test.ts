import jwt from 'jsonwebtoken';
import { Permit } from 'permitio';
import request from 'supertest';
import { describe, expect, test, vi } from 'vitest';
import { createApp } from '#src/app';
import { createAuthorization, type PermitChecker } from '#src/middleware/authorization';

const secret = process.env['ACCESS_TOKEN_SECRET'] ?? '';
const bearer = (username: string) =>
  `Bearer ${jwt.sign({ username }, secret, { algorithm: 'HS256', expiresIn: '15m' })}`;

type Check = Parameters<PermitChecker['check']>;

/** A PDP stand-in that records each check and answers `allow`. */
function recordingPermit(allow: boolean) {
  const checks: Check[] = [];
  const permit: PermitChecker = {
    check: vi.fn(async (...args: Check) => {
      checks.push(args);
      return allow;
    }),
  };
  return { app: createApp(createAuthorization(permit)), checks };
}

describe('authorization', () => {
  test('checks the method as the action and the path as the resource, with the body', async () => {
    const { app, checks } = recordingPermit(true);
    await request(app)
      .put('/post/42?draft=1')
      .send({ published: false })
      .set('Authorization', bearer('writer@permit-blog.app'))
      .expect(200, { hello: 'Authenticated' });
    expect(checks).toEqual([
      [
        'writer@permit-blog.app',
        'put',
        { type: 'post', key: '42', attributes: { published: false } },
      ],
    ]);
  });

  test('a create has no instance key, and a request without a JSON object body no attributes', async () => {
    const { app, checks } = recordingPermit(true);
    const writer = bearer('writer@permit-blog.app');
    await request(app).post('/comment').set('Authorization', writer).expect(200);
    await request(app).post('/comment').send([1, 2]).set('Authorization', writer).expect(200);
    await request(app)
      .post('/comment')
      .set('Content-Type', 'text/plain')
      .send('published')
      .set('Authorization', writer)
      .expect(200);
    expect(checks.map(([, , resource]) => resource)).toEqual([
      { type: 'comment', attributes: {} },
      { type: 'comment', attributes: {} },
      { type: 'comment', attributes: {} },
    ]);
  });

  test('a denial is a 403 and the handler does not run', async () => {
    const { app } = recordingPermit(false);
    const res = await request(app)
      .delete('/author/1')
      .set('Authorization', bearer('commenter@permit-blog.app'))
      .expect(403);
    expect(res.text).toBe('Forbidden');
  });

  test('an unauthenticated request never reaches Permit', async () => {
    const { app, checks } = recordingPermit(true);
    await request(app).post('/post').expect(401);
    expect(checks).toEqual([]);
  });

  test('a body that is not JSON is a 400 before any check', async () => {
    const { app, checks } = recordingPermit(true);
    await request(app)
      .post('/post')
      .set('Content-Type', 'application/json')
      .send('{"published":')
      .set('Authorization', bearer('admin@permit-blog.app'))
      .expect(400);
    expect(checks).toEqual([]);
  });

  test('a PDP that does not answer is a 502, not a 403', async () => {
    // Nothing listens on port 9 of 127.0.0.1, so the SDK's request fails to connect.
    const permit = new Permit({
      token: 'unused',
      pdp: 'http://127.0.0.1:9',
      log: { level: 'silent' },
    });
    const app = createApp(createAuthorization(permit));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app)
      .post('/post')
      .set('Authorization', bearer('admin@permit-blog.app'))
      .expect(502);
    expect(res.body).toEqual({ error: 'The authorization service did not answer' });
    expect(errors).toHaveBeenCalledOnce();
    errors.mockRestore();
  });

  test('any other error is a 500', async () => {
    const permit: PermitChecker = {
      check: async () => {
        throw new TypeError('boom');
      },
    };
    const app = createApp(createAuthorization(permit));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await request(app)
      .post('/post')
      .set('Authorization', bearer('admin@permit-blog.app'))
      .expect(500, { error: 'Internal error' });
    expect(errors).toHaveBeenCalledWith('POST /post: boom');
    errors.mockRestore();
  });
});
