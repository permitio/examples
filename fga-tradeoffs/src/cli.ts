/**
 * Runs the four approaches one after the other and prints each one's answers, as the original
 * index.js did: `pnpm run-all`. Exits non-zero when an approach disagrees with the rule.
 */
import { APPROACHES, runApproach } from '#src/approaches';
import { loadConfig } from '#src/config';
import { loadDataset, ruleAllows } from '#src/data';
import { createPermit } from '#src/permit';

const config = loadConfig();
const permit = createPermit(config);
const data = loadDataset();
const expected = data.Visit.map((visit) => ruleAllows(visit, data));
console.log(`The rule:     ${JSON.stringify(expected)}`);

let failed = false;
for (const approach of APPROACHES) {
  const result = await runApproach(
    { api: permit.api, permit, data, opaUrl: config.opaUrl, apiKey: config.apiKey },
    approach,
  );
  const answers = result.decisions.map((d) => d.allowed);
  const matches = answers.every((allowed, i) => allowed === expected[i]);
  failed ||= !matches;
  const requests = `${result.pdpRequests} PDP request${result.pdpRequests === 1 ? '' : 's'}`;
  console.log(
    `${approach.id.padEnd(12)}  ${JSON.stringify(answers)}  ${matches ? 'matches' : 'DIFFERS'}, ` +
      `${result.syncWrites} writes, ${requests}`,
  );
}
process.exitCode = failed ? 1 : 0;
