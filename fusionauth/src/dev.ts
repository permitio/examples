import { createServer } from 'vite';
import { createApp } from '#src/app';
import { type AppConfig, loadAppConfig } from '#src/config';
import { createPermit } from '#src/permit';

/** `pnpm dev`: the same app, with Vite's dev server serving the React client and reloading it. */
let config: AppConfig;
try {
  config = loadAppConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
const app = createApp({
  permit: createPermit({
    token: config.permitApiKey,
    apiUrl: config.permitApiUrl,
    pdp: config.pdpUrl,
  }),
  fusionAuth: config.fusionAuth,
  appUrl: config.appUrl,
  webhookSecret: config.webhookSecret,
  sessionSecret: config.sessionSecret,
  client: vite.middlewares,
  contentSecurityPolicy: false,
});
app.listen(config.port, () => {
  console.log(`Dev server on ${config.appUrl}; asking the PDP at ${config.pdpUrl}`);
});
