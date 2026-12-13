import { createApp } from '#src/app';
import { createAuth0Authenticator } from '#src/auth';
import { loadAppConfig, loadAuthConfig, loadPermitConfig } from '#src/config';
import { createPermit } from '#src/permit';
import { Store } from '#src/store';

const appConfig = loadAppConfig();
const authConfig = loadAuthConfig();
const store = new Store(appConfig.dbPath);
const app = createApp({
  auth: createAuth0Authenticator(authConfig),
  authConfig,
  store,
  permit: createPermit(loadPermitConfig()),
});

const server = app.listen(appConfig.port, () => {
  console.log(`Multitenant todos on http://localhost:${appConfig.port}`);
});

// As a container's PID 1, Node would otherwise ignore `docker compose down`'s SIGTERM.
process.on('SIGTERM', () => {
  server.close(() => {
    store.close();
    process.exit(0);
  });
});
