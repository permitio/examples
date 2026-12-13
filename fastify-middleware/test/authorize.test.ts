import { Permit } from 'permitio';
import { describe, expect, test, vi } from 'vitest';
import { buildApp } from '#src/app';
import { createPermitMiddleware, type PermitChecker } from '#src/plugins/authorize';

type Check = Parameters<PermitChecker['check']>;

/** An app whose checks go to a stand-in that records each one and answers `allow`. */
function recordingApp(allow: boolean) {
  const checks: Check[] = [];
  const permit: PermitChecker = {
    check: vi.fn(async (...args: Check) => {
      checks.push(args);
      return allow;
    }),
  };
  return { app: buildApp(createPermitMiddleware(permit), { logger: false }), checks };
}

const writer = { user: 'writer@permit-blog.app' };

describe('the authorization hook', () => {
  test('checks the method as the action and the route as the resource, with the body', async () => {
    const { app, checks } = recordingApp(true);
    const res = await app.inject({
      method: 'PUT',
      url: '/post?draft=1',
      headers: writer,
      payload: { published: false },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ hello: 'private' });
    expect(checks).toEqual([
      ['writer@permit-blog.app', 'put', { type: 'post', attributes: { published: false } }],
    ]);
  });

  test('a body that is not a JSON object sends no attributes', async () => {
    const { app, checks } = recordingApp(true);
    await app.inject({ method: 'POST', url: '/comment', headers: writer });
    await app.inject({ method: 'POST', url: '/comment', headers: writer, payload: [1, 2] });
    await app.inject({
      method: 'POST',
      url: '/comment',
      headers: { ...writer, 'content-type': 'text/plain' },
      payload: 'published',
    });
    expect(checks.map(([, , resource]) => resource)).toEqual([
      { type: 'comment', attributes: {} },
      { type: 'comment', attributes: {} },
      { type: 'comment', attributes: {} },
    ]);
  });

  test('a denial is a 403 and the handler does not run', async () => {
    const { app } = recordingApp(false);
    const res = await app.inject({ method: 'DELETE', url: '/author', headers: writer });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'Forbidden' });
  });

  test('the public reads never reach Permit', async () => {
    const { app, checks } = recordingApp(false);
    const res = await app.inject({ method: 'GET', url: '/post' });
    expect(res.statusCode).toBe(200);
    expect(checks).toEqual([]);
  });

  test('a body that is not JSON is a 400 before any check', async () => {
    const { app, checks } = recordingApp(true);
    const res = await app.inject({
      method: 'POST',
      url: '/post',
      headers: { ...writer, 'content-type': 'application/json' },
      payload: '{"published":',
    });
    expect(res.statusCode).toBe(400);
    expect(checks).toEqual([]);
  });

  test('a PDP that does not answer is a 502, not a 403', async () => {
    // Nothing listens on port 9 of 127.0.0.1, so the SDK's request fails to connect.
    const permit = new Permit({
      token: 'unused',
      pdp: 'http://127.0.0.1:9',
      log: { level: 'silent' },
    });
    const app = buildApp(createPermitMiddleware(permit), { logger: false });
    const res = await app.inject({ method: 'POST', url: '/post', headers: writer });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: 'The authorization service did not answer' });
  });

  test('any other error is a 500 that does not show its message', async () => {
    const permit: PermitChecker = {
      check: async () => {
        throw new TypeError('internal detail');
      },
    };
    const app = buildApp(createPermitMiddleware(permit), { logger: false });
    const res = await app.inject({ method: 'POST', url: '/post', headers: writer });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'Internal error' });
  });
});
