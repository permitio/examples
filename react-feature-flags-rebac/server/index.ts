// Starts the server: the API under /api and the built React app (`pnpm build` writes dist/).
// Run: pnpm start, or the app service in docker-compose.yml.
import { fileURLToPath } from 'node:url';
import { builtClient, createApp } from '#server/app';
import { createPermit } from '#server/permit';
import { createStore } from '#server/store';

const port = Number(process.env['PORT'] || 3000);

let permit;
try {
  permit = createPermit(process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const app = createApp({
  permit,
  store: createStore(),
  client: builtClient(fileURLToPath(new URL('../dist', import.meta.url))),
});

const server = app.listen(port, '0.0.0.0', (error) => {
  if (error) throw error;
  console.log(`Document manager on http://localhost:${port}`);
});

// Docker sends SIGTERM on `docker compose down`; close the server instead of waiting to be killed.
process.on('SIGTERM', () => server.close());
