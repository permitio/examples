import { loadMockStytchConfig, type MockStytchConfig } from '#src/config';
import { createMockStytch } from '#mock/stytch';

/**
 * Runs the mock Stytch (`pnpm mock-stytch`, or the `mock-stytch` service in Docker Compose). Once
 * the app answers, it sends a create event for each seed organization and member, as if they had
 * just been created in Stytch.
 */
let config: MockStytchConfig;
try {
  config = loadMockStytchConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const mock = createMockStytch(config);
const healthUrl = new URL('/healthy', config.webhookUrl);

async function waitForApp(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if ((await fetch(healthUrl, { signal: AbortSignal.timeout(2_000) })).ok) return;
    } catch {
      // Not up yet: try again below.
    }
    if (Date.now() > deadline) throw new Error(`The app did not answer at ${healthUrl}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

mock.app.listen(config.port, '0.0.0.0', async () => {
  console.log(
    `mock-stytch: Stytch API on port ${config.port}; webhooks go to ${config.webhookUrl}`,
  );
  try {
    await waitForApp(120_000);
    const failed = (await mock.replay()).filter((e) => e.status >= 300);
    if (failed.length > 0) console.error(`mock-stytch: ${failed.length} seed events failed`);
  } catch (err) {
    console.error(`mock-stytch: could not send the seed events: ${String(err)}`);
  }
});
