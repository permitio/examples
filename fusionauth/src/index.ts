import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from '#src/app';
import { type AppConfig, loadAppConfig } from '#src/config';
import { createPermit } from '#src/permit';

let config: AppConfig;
try {
  config = loadAppConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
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
  client: express.static(distDir),
  contentSecurityPolicy: true,
});
app.listen(config.port, '0.0.0.0', () => {
  console.log(`Listening on port ${config.port}; open ${config.appUrl}`);
  console.log(`Asking the PDP at ${config.pdpUrl}; signing in through ${config.fusionAuth.url}`);
});
