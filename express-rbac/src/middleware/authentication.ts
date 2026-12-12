import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { loadAccessTokenSecret } from '#src/config';

/** Who sent the request, from the access token's claims. */
export interface AuthenticatedUser {
  username: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

const secret = loadAccessTokenSecret();

/**
 * The blog post's authentication mock: it reads the user from an HS256 JWT in the `Authorization:
 * Bearer` header. A missing, invalid or expired token, or one without a `username`, gets 401.
 */
const authentication: RequestHandler = (req, res, next) => {
  const [scheme, token] = req.headers.authorization?.split(' ') ?? [];
  if (scheme !== 'Bearer' || !token) {
    res.sendStatus(401);
    return;
  }
  jwt.verify(token, secret, { algorithms: ['HS256'] }, (err, claims) => {
    const username = typeof claims === 'object' && claims !== null ? claims['username'] : undefined;
    if (err || typeof username !== 'string' || username === '') {
      res.sendStatus(401);
      return;
    }
    req.user = { username };
    next();
  });
};

export default authentication;
