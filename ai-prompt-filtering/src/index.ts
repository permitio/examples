import { Permit } from 'permitio';
import { chooseClassifiers } from '#src/choose-classifiers';
import { loadAppConfig } from '#src/config';
import { runScenarios, SCENARIOS } from '#src/scenarios';

/**
 * Runs the five scenario prompts through a classifier and Permit, and prints each decision. Exits
 * with code 1 when a classification or a permission check fails.
 */
try {
  const config = loadAppConfig();
  const { classifiers, description } = chooseClassifiers(config);
  console.log(description);
  // The SDK's own logging is off: checkAccess logs each decision and each failure.
  const permit = new Permit({ token: config.apiKey, pdp: config.pdpUrl, log: { level: 'silent' } });
  await runScenarios(SCENARIOS, classifiers, permit, (line) => console.log(line));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
