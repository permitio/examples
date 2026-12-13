// Starts the backend: the API under /api and, when dist/ exists, the built Vue app.
// Run: pnpm dev (with .env), pnpm start, or the app service in docker-compose.yml.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from '#backend/app';
import { createStore } from '#backend/database';
import { createTokenVerifier } from '#backend/firebase';
import { createPermit } from '#backend/middleware/permissions/permit';

const port = Number(process.env['PORT'] || 3000);
const staticDir = resolve(process.env['STATIC_DIR'] || 'dist');

const app = createApp({
  permit: createPermit(process.env),
  verifier: createTokenVerifier(process.env),
  store: createStore(process.env['DATA_DIR'] || '.data'),
  ...(existsSync(staticDir) ? { staticDir } : {}),
});

const server = app.listen(port, (error) => {
  if (error) throw error;
  const emulator = process.env['FIREBASE_AUTH_EMULATOR_HOST'];
  console.log(`Food delivery on http://localhost:${port}`);
  if (emulator) console.log(`Accepting ID tokens from the Auth Emulator at ${emulator}`);
});

// Docker sends SIGTERM on `docker compose down`; close the server instead of waiting to be killed.
process.on('SIGTERM', () => server.close());
