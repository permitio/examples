import { KICKSTART_CLIENT_ID, loadSetupConfig } from '#src/config';
import { listUsers, waitForKickstart } from '#src/fusionauth';
import { loadDecisions } from '#e2e/mock-pdp';

/**
 * Replaces the `setup` service in the browser test (`e2e/compose.e2e.yml`): it writes nothing to
 * Permit, and only waits until Kickstart has created the application and the users the mock PDP's
 * fixture lists, so the app starts once they can sign in.
 */
const TIMEOUT_MS = 180_000;

try {
  const config = loadSetupConfig();
  console.log(`Waiting for FusionAuth at ${config.fusionAuthUrl} to finish Kickstart`);
  await waitForKickstart(config.fusionAuthUrl, config.fusionAuthApiKey, KICKSTART_CLIENT_ID);
  const expected = Object.keys(loadDecisions().users);
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    const ids = new Set(
      (await listUsers(config.fusionAuthUrl, config.fusionAuthApiKey)).map((u) => u.id),
    );
    const missing = expected.filter((id) => !ids.has(id));
    if (missing.length === 0) break;
    if (Date.now() >= deadline)
      throw new Error(`Kickstart did not create the users ${missing.join(', ')}`);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  console.log('FusionAuth has the demo users. The test setup writes nothing to Permit.');
} catch (err) {
  console.error(`Test setup failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
