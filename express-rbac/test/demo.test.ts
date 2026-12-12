import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, test } from 'vitest';
import app from '#src/app';
import { DEMO_USERS } from '#src/policy';

const secret = process.env['ACCESS_TOKEN_SECRET'] ?? '';

describe('demo page', () => {
  test('serves the page and its script', async () => {
    const page = await request(app).get('/').expect(200).expect('Content-Type', /html/);
    expect(page.text).toContain('<h1>Blog API with Permit</h1>');
    await request(app)
      .get('/app.js')
      .expect(200)
      .expect('Content-Type', /javascript/);
    await request(app).get('/style.css').expect(200).expect('Content-Type', /css/);
  });

  test('lists the demo users', async () => {
    const res = await request(app).get('/demo/users').expect(200);
    expect(res.body).toEqual(DEMO_USERS);
  });

  test('signs a 15-minute HS256 token for a demo user', async () => {
    const res = await request(app)
      .post('/demo/token')
      .send({ username: 'commenter@permit-blog.app' })
      .expect(200);
    const claims = jwt.verify(res.body.token, secret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    expect(claims['username']).toBe('commenter@permit-blog.app');
    expect((claims.exp ?? 0) - (claims.iat ?? 0)).toBe(15 * 60);
  });

  test.each([
    ['another user', { username: 'mallory@example.com' }],
    ['no username', {}],
    ['a username that is not a string', { username: ['admin@permit-blog.app'] }],
  ])('refuses a token for %s', async (_name, body) => {
    await request(app).post('/demo/token').send(body).expect(400);
  });

  test('refuses a token without a body', async () => {
    await request(app).post('/demo/token').expect(400);
  });
});
