import type { RequestHandler } from 'express';
import { unauthorized } from '#backend/errors';
import type { SignedInUser } from '#backend/locals';

/** What verifyIdToken needs from the Firebase Admin SDK, so tests can pass a fake. */
export interface TokenVerifier {
  verifyIdToken(token: string): Promise<{ uid: string; email?: string; name?: unknown }>;
}

const BEARER = /^Bearer (\S+)$/;

/**
 * Express middleware that verifies the Firebase ID token the Vue app sends as `Authorization:
 * Bearer <token>`, and puts the signed-in user in `res.locals.user` for the authorization checks.
 * Without a valid token it answers 401.
 */
export function verifyIdToken(verifier: TokenVerifier): RequestHandler {
  return async (req, res, next) => {
    // Extract the token from the request headers.
    const token = BEARER.exec(req.header('authorization') ?? '')?.[1];
    if (token === undefined) throw unauthorized('You are not signed in.');

    let user: SignedInUser;
    try {
      const decoded = await verifier.verifyIdToken(token);
      const name = typeof decoded.name === 'string' && decoded.name ? decoded.name : undefined;
      user = {
        uid: decoded.uid,
        ...(decoded.email === undefined ? {} : { email: decoded.email }),
        name: name ?? decoded.email ?? decoded.uid,
      };
    } catch (error) {
      console.warn(`Rejected an ID token: ${error instanceof Error ? error.message : error}`);
      throw unauthorized('Your sign-in has expired or is not valid. Sign in again.');
    }

    // Attach the user for the next middleware.
    res.locals.user = user;
    next();
  };
}
