import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { TokenVerifier } from '#backend/middleware/authentication';

/**
 * The Firebase Admin SDK's token verifier for the project `FIREBASE_PROJECT_ID`. Verifying an ID
 * token needs only the project ID (the SDK fetches Google's public keys); a service account from
 * GOOGLE_APPLICATION_CREDENTIALS is used when it is set. With FIREBASE_AUTH_EMULATOR_HOST set, the
 * SDK accepts the Auth Emulator's tokens instead.
 */
export function createTokenVerifier(env: NodeJS.ProcessEnv): TokenVerifier {
  const projectId = env['FIREBASE_PROJECT_ID'];
  if (!projectId) {
    throw new Error(
      'FIREBASE_PROJECT_ID is not set. Run the app with Docker Compose, or see .env.example.',
    );
  }
  return getAuth(initializeApp({ projectId }));
}
