import { type AppDeps, createDashboardApp, createWebhookApp } from '#src/app';
import { type AppConfig, loadAppConfig } from '#src/config';
import { DeliveryLog } from '#src/deliveries';
import { createPermit } from '#src/permit';
import { createStytchClient } from '#src/stytch';

let config: AppConfig;
try {
  config = loadAppConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const deps: AppDeps = {
  permit: createPermit({
    token: config.permitApiKey,
    apiUrl: config.permitApiUrl,
    pdp: config.pdpUrl,
  }),
  stytch: createStytchClient(config.stytch),
  webhookSecret: config.stytch.webhookSecret,
  deliveries: new DeliveryLog(),
};

createWebhookApp(deps).listen(config.port, '0.0.0.0', () => {
  console.log(`Stytch webhooks: POST http://localhost:${config.port}/webhooks/stytch`);
  console.log(`Reading members from Stytch at ${config.stytch.apiUrl}`);
});
createDashboardApp(deps).listen(config.dashboardPort, config.dashboardHost, () => {
  console.log(
    `Dashboard: http://localhost:${config.dashboardPort}; asking the PDP at ${config.pdpUrl}`,
  );
});
