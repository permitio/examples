// `pnpm dev`: the same server, with Vite's dev server serving the React app and reloading it.
// Reads .env; needs a PDP at PERMIT_PDP_URL (see the README).
import { createServer } from 'vite';
import { createApp } from '#server/app';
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

const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
const app = createApp({ permit, store: createStore(), client: vite.middlewares });
app.listen(port, (error) => {
  if (error) throw error;
  console.log(
    `Dev server on http://localhost:${port}; asking the PDP at ${process.env['PERMIT_PDP_URL']}`,
  );
});
