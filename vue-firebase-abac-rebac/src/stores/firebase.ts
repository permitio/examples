import type { FirebaseOptions } from 'firebase/app';
import { EMULATOR_PROJECT_ID } from '#shared/demo';

const env = import.meta.env;

/**
 * The config of your Firebase web app (Firebase console: Project settings > Your apps), read from
 * the VITE_FIREBASE_* variables at build time. Without them, the app uses the Auth Emulator's demo
 * project, which needs no real values.
 */
export const firebaseConfig: FirebaseOptions = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'demo-api-key',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || `${EMULATOR_PROJECT_ID}.firebaseapp.com`,
  projectId: env.VITE_FIREBASE_PROJECT_ID || EMULATOR_PROJECT_ID,
  ...(env.VITE_FIREBASE_APP_ID ? { appId: env.VITE_FIREBASE_APP_ID } : {}),
};

/** Where the browser reaches the Auth Emulator, or undefined to use Firebase itself. */
export const authEmulatorUrl: string | undefined = env.VITE_FIREBASE_AUTH_EMULATOR_URL || undefined;
