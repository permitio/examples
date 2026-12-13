// Creates the demo users in the Firebase Auth Emulator, with fixed user IDs, so they match the
// users setup.ts creates in Permit. Only for the emulator: it refuses to run against a real
// project.
import { initializeApp } from 'firebase-admin/app';
import { type Auth, getAuth } from 'firebase-admin/auth';
import { DEMO_PASSWORD, DEMO_USERS, EMULATOR_PROJECT_ID } from '#shared/demo';
import type { Log } from '#setup/setup';

/** The part of the Admin SDK's Auth that this uses, so tests can pass a fake. */
export type UserAdmin = Pick<Auth, 'createUser' | 'updateUser'>;

const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;

/** Creates each demo user, or resets the email, name and password of one that exists. */
export async function writeEmulatorUsers(auth: UserAdmin, log: Log): Promise<void> {
  for (const { uid, email, name } of DEMO_USERS) {
    const account = { email, displayName: name, password: DEMO_PASSWORD };
    try {
      await auth.createUser({ uid, ...account });
      log(`  created  ${email} (${uid})`);
    } catch (error) {
      if (codeOf(error) !== 'auth/uid-already-exists') throw error;
      await auth.updateUser(uid, account);
      log(`  updated  ${email} (${uid})`);
    }
  }
}

export async function createEmulatorUsers(env: NodeJS.ProcessEnv, log: Log): Promise<void> {
  if (!env['FIREBASE_AUTH_EMULATOR_HOST']) {
    throw new Error('FIREBASE_AUTH_EMULATOR_HOST is not set: demo users go only to the emulator.');
  }
  const projectId = env['FIREBASE_PROJECT_ID'] || EMULATOR_PROJECT_ID;
  const app = initializeApp({ projectId }, 'emulator-users');
  await writeEmulatorUsers(getAuth(app), log);
}
