import { resolve } from 'node:path';
import { Permit } from 'permitio';
import { loadConfig } from '#src/config';
import { describeError } from '#src/errors';
import {
  assertNoSecrets,
  dataFile,
  type ExportFile,
  missingConditionSets,
  policyFiles,
  replaceFolder,
} from '#src/export-files';
import { RESOURCE_SETS, USER_SETS } from '#src/model';
import { fetchData, fetchModules } from '#src/opa';
import { decisionsProbe, PdpNotReadyError, waitUntilReady } from '#src/wait-for-pdp';

const ROOT = resolve(import.meta.dirname, '..');

const SET_KEYS = [...USER_SETS, ...RESOURCE_SETS].map((set) => set.key);

/**
 * Waits until the PDP decides as the example's policy says and has a generated module for each of
 * its user sets and resource sets, then saves the Rego modules its OPA runs to `policy/` and the
 * data Permit sent it to `data/data.json`. Docker Compose runs it after setup; `pnpm export-policy`
 * runs it by hand.
 */
try {
  const config = loadConfig();
  const permit = new Permit({ token: config.apiKey, apiUrl: config.apiUrl, pdp: config.pdpUrl });
  const log = (line: string) => console.log(`  ${line}`);
  console.log(`Waiting for the PDP at ${config.pdpUrl} to apply the policy`);
  await waitUntilReady(decisionsProbe(permit), log);
  console.log(`Reading the policy and data from the PDP's OPA at ${config.opaUrl}`);
  let policy: ExportFile[] = [];
  await waitUntilReady(async () => {
    policy = policyFiles(await fetchModules(config.opaUrl, config.apiKey));
    const missing = missingConditionSets(policy, SET_KEYS);
    return missing.length === 0 ? undefined : `no generated module yet for ${missing.join(', ')}`;
  }, log);
  const data = dataFile(await fetchData(config.opaUrl, config.apiKey));
  assertNoSecrets([...policy, data], config.apiKey);
  await replaceFolder(resolve(ROOT, 'policy'), policy);
  await replaceFolder(resolve(ROOT, 'data'), [data]);
  console.log(`Wrote ${policy.length} modules to policy/ and the data to data/data.json.`);
} catch (err) {
  console.error(`Export failed: ${describeError(err)}`);
  if (err instanceof PdpNotReadyError)
    console.error(
      'Check that the PDP runs with an API key of the same environment, and read its logs.',
    );
  process.exitCode = 1;
}
