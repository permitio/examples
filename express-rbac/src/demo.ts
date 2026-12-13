import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';
import jwt from 'jsonwebtoken';
import { loadAccessTokenSecret } from '#src/config';
import { DEMO_USERS } from '#src/policy';

const secret = loadAccessTokenSecret();

/**
 * The demo page at `/`, which sends the API's requests as each demo user, and the token endpoint it
 * signs in with. The blog post's tests sign their tokens the same way. `POST /demo/token` gives a
 * 15-minute token for a demo user only, and only to a caller that can reach the app: Compose
 * publishes it on 127.0.0.1.
 */
const demo = Router();

demo.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

demo.get('/demo/users', (_req, res) => {
  res.json(DEMO_USERS.map(({ key, name, role, attributes }) => ({ key, name, role, attributes })));
});

demo.post('/demo/token', (req, res) => {
  const username: unknown = (req.body as { username?: unknown } | undefined)?.username;
  if (!DEMO_USERS.some((u) => u.key === username)) {
    res.status(400).json({ error: 'username must be one of the demo users' });
    return;
  }
  const token = jwt.sign({ username }, secret, { algorithm: 'HS256', expiresIn: '15m' });
  res.json({ token });
});

export default demo;
