// The Firebase project the app signs users in to. The defaults point at the Firebase Auth emulator
// that Docker Compose runs, with a `demo-` project: no real Firebase project or key is involved.
// For a real project, set the VITE_FIREBASE_* values from its web app config (see .env.example) and
// set VITE_FIREBASE_AUTH_EMULATOR_URL to an empty value.
const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'demo-api-key',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'demo-food-delivery.firebaseapp.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'demo-food-delivery',
  ...(env.VITE_FIREBASE_APP_ID ? { appId: env.VITE_FIREBASE_APP_ID } : {}),
};

/** The Auth emulator's address, or `undefined` to use the real Firebase Auth. */
export const authEmulatorUrl: string | undefined =
  env.VITE_FIREBASE_AUTH_EMULATOR_URL === undefined
    ? 'http://localhost:9099'
    : env.VITE_FIREBASE_AUTH_EMULATOR_URL || undefined;
