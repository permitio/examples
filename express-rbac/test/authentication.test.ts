import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, test } from 'vitest';
import authentication from '#src/middleware/authentication';

const secret = process.env['ACCESS_TOKEN_SECRET'] ?? '';

/** The middleware in front of a handler that echoes the user it set. */
const app = express().get('/private', authentication, (req, res) => {
  res.json(req.user);
});

const sign = (claims: object, options: jwt.SignOptions = {}, key = secret) =>
  jwt.sign(claims, key, { algorithm: 'HS256', expiresIn: '15m', ...options });

describe('authentication', () => {
  test('a valid token sets the user', async () => {
    const res = await request(app)
      .get('/private')
      .set('Authorization', `Bearer ${sign({ username: 'writer@permit-blog.app' })}`)
      .expect(200);
    expect(res.body).toEqual({ username: 'writer@permit-blog.app' });
  });

  test.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['no token after Bearer', 'Bearer '],
    ['another scheme', `Basic ${sign({ username: 'a' })}`],
    ['a token that is not a JWT', 'Bearer not-a-jwt'],
    ['a token signed with another key', `Bearer ${sign({ username: 'a' }, {}, 'x'.repeat(32))}`],
    ['an expired token', `Bearer ${sign({ username: 'a' }, { expiresIn: -10 })}`],
    ['a token without a username', `Bearer ${sign({ sub: 'a' })}`],
    ['a token whose username is not a string', `Bearer ${sign({ username: 7 })}`],
    ['an unsigned token', `Bearer ${jwt.sign({ username: 'a' }, null, { algorithm: 'none' })}`],
  ])('%s gets 401', async (_name, header) => {
    const req = request(app).get('/private');
    if (header !== undefined) req.set('Authorization', header);
    await req.expect(401);
  });
});
