// Starts the server: the API under /api and, when dist/ exists, the built Vue app.
// Run: pnpm dev (with .env), pnpm start, or the app service in docker-compose.yml.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from '#backend/app';
import { createFirebaseAuth } from '#backend/middleware/authentication';
import { createPermit } from '#backend/middleware/permissions/permit';
import { createStore } from '#backend/store';

const port = Number(process.env['PORT'] || 3000);
const staticDir = resolve(process.env['STATIC_DIR'] || 'dist');

const app = createApp({
  auth: createFirebaseAuth(process.env),
  permit: createPermit(process.env),
  store: createStore(process.env['DATA_DIR'] || '.data'),
  ...(existsSync(staticDir) ? { staticDir } : {}),
});

const server = app.listen(port, (error) => {
  if (error) throw error;
  console.log(`Food delivery API on http://localhost:${port}/api`);
});

// Docker sends SIGTERM on `docker compose down`; close the server instead of waiting to be killed.
process.on('SIGTERM', () => server.close());
