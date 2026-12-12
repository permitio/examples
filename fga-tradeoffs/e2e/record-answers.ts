/**
 * Records the PDP's answers for e2e/mock-permit.ts from an app that has run all four approaches
 * against a real Permit environment: `APP_URL=http://localhost:3000 pnpm record-answers`. Writes
 * e2e/pdp-answers.json.
 */
import { writeFileSync } from 'node:fs';

import type { ApproachId, RunResult } from '#src/approaches';
import { loadDataset } from '#src/data';

interface Entry {
  id: ApproachId;
  kind?: 'result' | 'error';
  result?: RunResult;
}

const appUrl = process.env['APP_URL'] ?? 'http://localhost:3000';
const response = await fetch(new URL('/api/results', appUrl));
if (!response.ok) throw new Error(`GET ${appUrl}/api/results answered HTTP ${response.status}`);
const entries = (await response.json()) as Entry[];

function resultOf(id: ApproachId): RunResult {
  const entry = entries.find((e) => e.id === id);
  if (entry?.kind !== 'result' || !entry.result)
    throw new Error(`The app has no result for ${id}: run all four approaches first`);
  return entry.result;
}

const visits = loadDataset().Visit;
const keyed = <T>(result: RunResult, value: (i: number) => T) =>
  Object.fromEntries(visits.map((visit, i) => [visit.appointment_id, value(i)]));

const flat = resultOf('flat');
const single = resultOf('foreign-key');
const custom = resultOf('custom-rego');
const graph = resultOf('graph');
const allowedOf = (result: RunResult) => result.decisions.map((d) => d.allowed);
if (JSON.stringify(allowedOf(single)) !== JSON.stringify(allowedOf(custom)))
  throw new Error('The custom Rego and foreign-key approaches disagree: record from a clean run');

const answers = {
  $comment:
    "The PDP's answers in a run against Permit, recorded by e2e/record-answers.ts. flat: each " +
    'question of the bulk checks. single: the one check per visit of the custom Rego and ' +
    'foreign-key approaches. graph: the visit roles getUserPermissions returned.',
  flat: Object.fromEntries(
    flat.decisions.flatMap((d) => d.questions.map((q) => [q.label, q.allowed] as const)),
  ),
  single: keyed(single, (i) => single.decisions[i]?.allowed ?? false),
  graph: keyed(graph, (i) =>
    (graph.decisions[i]?.questions ?? []).filter((q) => q.allowed).map((q) => q.label),
  ),
};
writeFileSync(
  new URL('pdp-answers.json', import.meta.url),
  `${JSON.stringify(answers, null, 2)}\n`,
);
console.log('Wrote e2e/pdp-answers.json');
