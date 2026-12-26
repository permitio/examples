// `pnpm dev`: the same server, with Vite's dev server serving the React app and reloading it.
// Reads .env; needs a PDP at PERMIT_PDP_URL (see the README).
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { createApp } from '#server/app';
import { createPermit } from '#server/permit';
import { createStore } from '#server/store';

// Read here, not with `node --env-file`: next to `--watch-path`, Node then watches the whole folder
// of .env on macOS and Windows, and the files Vite writes in node_modules restart the server
// without end.
if (existsSync('.env')) process.loadEnvFile('.env');

const port = Number(process.env['PORT'] || 3000);

let permit;
try {
  permit = createPermit(process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
const app = createApp({ permit, store: createStore(), client: vite.middlewares });
app.listen(port, (error) => {
  if (error) throw error;
  console.log(
    `Dev server on http://localhost:${port}; asking the PDP at ${process.env['PERMIT_PDP_URL']}`,
  );
});
