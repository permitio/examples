// Creates the demo users in the Auth Emulator that playwright.config.ts starts, as the setup
// service does for Docker Compose.
import { EMULATOR_PROJECT_ID } from '#shared/demo';
import { createEmulatorUsers } from '#setup/emulator-users';

export default async function globalSetup(): Promise<void> {
  process.env['FIREBASE_AUTH_EMULATOR_HOST'] = '127.0.0.1:39099';
  await createEmulatorUsers({ ...process.env, FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID }, () => {});
}
