import { createServer } from 'node:http';

import { createApp } from '#src/app';
import { runApproach } from '#src/approaches';
import { type AppConfig, loadConfig } from '#src/config';
import { loadDataset } from '#src/data';
import { createPermit } from '#src/permit';

let config: AppConfig;
try {
  config = loadConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const permit = createPermit(config);
const data = loadDataset();
const app = createApp({
  data,
  run: (approach) =>
    runApproach(
      { api: permit.api, permit, data, opaUrl: config.opaUrl, apiKey: config.apiKey },
      approach,
    ),
});

createServer(app).listen(config.port, '0.0.0.0', () => {
  console.log(`Listening on port ${config.port}; asking the PDP at ${config.pdpUrl}`);
});
