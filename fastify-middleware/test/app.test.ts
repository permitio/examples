// The blog post's walkthrough, against the mock PDP (e2e/mock-pdp.ts), which answers from
// src/policy.ts as the real PDP does once setup has written the policy.
import { afterAll, describe, expect, test } from 'vitest';
import { buildApp } from '#src/app';
import { withPermitMiddleware } from '#src/plugins/authorize';

const ADMIN = 'admin@permit-blog.app';
const WRITER = 'writer@permit-blog.app';
const APPROVED_WRITER = 'approved_writer@permit-blog.app';
const COMMENTER = 'commenter@permit-blog.app';

const app = buildApp(withPermitMiddleware, { logger: false });
afterAll(() => app.close());

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function status(method: Method, url: string, user?: string, body?: object) {
  const res = await app.inject({
    method,
    url,
    ...(user === undefined ? {} : { headers: { user } }),
    ...(body === undefined ? {} : { payload: body }),
  });
  return res.statusCode;
}

describe('the blog API', () => {
  test('the reads are public', async () => {
    for (const url of ['/post', '/comment', '/author']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ hello: 'public' });
    }
  });

  test('a write without a user is a 401', async () => {
    for (const method of ['POST', 'PUT', 'DELETE'] as const)
      for (const url of ['/post', '/comment', '/author'])
        expect(await status(method, url)).toBe(401);
  });

  test('an admin may do anything', async () => {
    const res = await app.inject({ method: 'POST', url: '/author', headers: { user: ADMIN } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ hello: 'private' });
    for (const method of ['POST', 'PUT', 'DELETE'] as const)
      for (const url of ['/post', '/comment', '/author'])
        expect(await status(method, url, ADMIN)).toBe(200);
  });

  test('a writer may not create an author', async () => {
    const res = await app.inject({ method: 'POST', url: '/author', headers: { user: WRITER } });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'Forbidden' });
  });

  test('a writer updates and deletes posts, and creates only unpublished ones', async () => {
    expect(await status('PUT', '/post', WRITER)).toBe(200);
    expect(await status('DELETE', '/post', WRITER)).toBe(200);
    expect(await status('POST', '/post', WRITER, { published: false })).toBe(200);
    expect(await status('POST', '/post', WRITER, { published: true })).toBe(403);
    expect(await status('POST', '/post', WRITER)).toBe(403);
    expect(await status('POST', '/comment', WRITER)).toBe(403);
  });

  test('an approved writer may create any post', async () => {
    expect(await status('POST', '/post', APPROVED_WRITER, { published: true })).toBe(200);
    expect(await status('POST', '/post', APPROVED_WRITER, { published: false })).toBe(200);
  });

  test('a commenter creates comments and nothing else', async () => {
    expect(await status('POST', '/comment', COMMENTER)).toBe(200);
    expect(await status('PUT', '/comment', COMMENTER)).toBe(403);
    expect(await status('DELETE', '/comment', COMMENTER)).toBe(403);
    expect(await status('POST', '/post', COMMENTER, { published: false })).toBe(403);
  });

  test('an unknown user is denied', async () => {
    expect(await status('POST', '/comment', 'stranger@permit-blog.app')).toBe(403);
  });
});
