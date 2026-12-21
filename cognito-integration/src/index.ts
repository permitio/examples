import { Permit } from 'permitio';
import { createApp } from '#src/app';
import { createVerifiers } from '#src/auth';
import { type AppConfig, loadAppConfig } from '#src/config';

let config: AppConfig;
try {
  config = loadAppConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const permit = new Permit({ token: config.apiKey, apiUrl: config.apiUrl, pdp: config.pdpUrl });
const app = createApp({
  verifiers: createVerifiers(config.cognito),
  permit,
  cognito: config.cognito,
});

app.listen(config.port, '0.0.0.0', () => {
  console.log(`Listening on port ${config.port}; asking the PDP at ${config.pdpUrl}`);
  console.log(`Signing users in with the user pool ${config.cognito.userPoolId}`);
});
