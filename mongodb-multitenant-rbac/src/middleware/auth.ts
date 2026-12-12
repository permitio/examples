import type { RequestHandler } from 'express';
import { errors, jwtVerify, SignJWT } from 'jose';
import { isValidObjectId } from 'mongoose';
import { loadJwtSecret } from '#src/config';
import User, { type UserDocument } from '#src/models/User';

declare global {
  // oxlint-disable-next-line typescript/no-namespace -- Express's own types merge through it.
  namespace Express {
    interface Request {
      /** The signed-in user, set by authMiddleware. */
      user?: UserDocument;
    }
  }
}

const ALGORITHM = 'HS256';
const ISSUER = 'mongodb-multitenant-rbac';
const TOKEN_LIFETIME = '7d';

let secret: Uint8Array | undefined;
const jwtSecret = () => (secret ??= loadJwtSecret());

/** Signs a session token for the user: its `_id` as the subject, valid for seven days. */
export const generateToken = (userId: string): Promise<string> =>
  new SignJWT({})
    .setProtectedHeader({ alg: ALGORITHM })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(TOKEN_LIFETIME)
    .sign(jwtSecret());

/**
 * Checks the `Authorization: Bearer <token>` header and puts the token's user on `req.user`.
 * Answers 401 for a missing, expired or forged token, or one whose user no longer exists.
 */
export const authMiddleware: RequestHandler = async (req, res, next) => {
  const token = /^Bearer (\S+)$/.exec(req.header('Authorization') ?? '')?.[1];
  if (token === undefined) {
    res.status(401).json({ error: 'Sign in first: send Authorization: Bearer <token>' });
    return;
  }
  let subject: string | undefined;
  try {
    const { payload } = await jwtVerify(token, jwtSecret(), {
      algorithms: [ALGORITHM],
      issuer: ISSUER,
    });
    subject = payload.sub;
  } catch (err) {
    if (!(err instanceof errors.JOSEError)) throw err;
    res.status(401).json({ error: 'Invalid or expired token: sign in again' });
    return;
  }
  const user = isValidObjectId(subject) ? await User.findById(subject) : null;
  if (user === null) {
    res.status(401).json({ error: 'The token names no user: sign in again' });
    return;
  }
  req.user = user;
  next();
};

/** The signed-in user. Only for handlers behind authMiddleware. */
export function signedInUser(req: Express.Request): UserDocument {
  if (req.user === undefined)
    throw new Error('A route that needs a user is missing authMiddleware');
  return req.user;
}
