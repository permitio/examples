import type { RequestHandler } from 'express';
import { initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { HttpError } from '#backend/errors';

/** The part of Firebase Admin's `Auth` the middleware uses, so tests can pass a fake. */
export type IdTokenVerifier = Pick<Auth, 'verifyIdToken'>;

/**
 * Firebase Admin's Auth for the project `FIREBASE_PROJECT_ID`. Verifying ID tokens needs only the
 * project ID, no service account. With `FIREBASE_AUTH_EMULATOR_HOST` set, as Docker Compose and the
 * tests do, it trusts the tokens of the Auth emulator at that address: never set it in production.
 */
export function createFirebaseAuth(env: NodeJS.ProcessEnv): Auth {
  const projectId = env['FIREBASE_PROJECT_ID'];
  if (!projectId) {
    throw new Error(
      'FIREBASE_PROJECT_ID is not set. Run the app with Docker Compose, or see .env.example.',
    );
  }
  return getAuth(initializeApp({ projectId }));
}

/**
 * Express middleware that verifies the Firebase ID token the Vue app sends as `Authorization:
 * Bearer <token>`, and keeps the user's uid in `res.locals.uid` for the permission checks.
 */
export function verifyIdToken(auth: IdTokenVerifier): RequestHandler {
  return async (req, res, next) => {
    const header = req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
    if (token === '') throw new HttpError(401, 'You are not signed in.');
    try {
      const decoded = await auth.verifyIdToken(token);
      res.locals['uid'] = decoded.uid;
    } catch (error) {
      console.warn(
        `Rejected an ID token: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new HttpError(401, 'Your sign-in is not valid. Sign in again.');
    }
    next();
  };
}
