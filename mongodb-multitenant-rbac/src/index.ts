import { loadAppConfig, loadJwtSecret, loadPermitConfig } from '#src/config';
import { connectDB } from '#src/db';
import { describeError } from '#src/lib/errors';

try {
  const config = loadAppConfig();
  const { pdpUrl } = loadPermitConfig();
  loadJwtSecret();
  // Imported after the checks above, because src/lib/permit.ts reads the config as it loads.
  const { createApp } = await import('#src/app');
  await connectDB(config.mongodbUri);
  createApp().listen(config.port, '0.0.0.0', () => {
    console.log(`Listening on port ${config.port}; asking the PDP at ${pdpUrl}`);
  });
} catch (err) {
  console.error(`The app could not start: ${describeError(err)}`);
  process.exit(1);
}
