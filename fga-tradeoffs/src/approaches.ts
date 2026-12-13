import {
  type CheckResult,
  type Enforcer,
  flatCheck,
  graphCheck,
  singleCheck,
  type VisitDecision,
} from '#src/checks';
import type { Dataset, Visit } from '#src/data';
import { type CustomRego, loadCustomRego, readCustomRego } from '#src/opa';
import { SHARED_RULE_SETS, waitForPdp } from '#src/pdp-state';
import {
  addAllowedVisitRule,
  ALLOWED_VISIT_RULE,
  clearExampleData,
  flatSync,
  graphSync,
  type PermitApi,
  syncUser,
} from '#src/sync';

export type ApproachId = 'flat' | 'custom-rego' | 'graph' | 'foreign-key';

/** One way to model the rule, in the order of the blog post. */
export interface Approach {
  id: ApproachId;
  title: string;
  /** What the approach costs. */
  tradeoff: string;
  /** Where the rule lives. */
  ruleLivesIn: string;
  /** The files to read for it. */
  files: string[];
  customRego: CustomRego;
  /** The resource sets the `user` role has a rule on while the approach runs. */
  ruleSets: readonly string[];
  sync: (api: PermitApi, data: Dataset) => Promise<number>;
  check: (permit: Enforcer, visits: readonly Visit[]) => Promise<CheckResult>;
}

export const APPROACHES: readonly Approach[] = [
  {
    id: 'flat',
    title: 'Tradeoff 1: dirty enforcement code',
    tradeoff:
      'Three simple conditions in Permit, one per entity. The app asks about the visit, each ' +
      'diagnosis and the practitioner, and combines the answers itself.',
    ruleLivesIn: 'The app: flatCheck ANDs the answers',
    files: ['src/checks.ts (flatCheck)', 'terraform/main.tf'],
    customRego: 'reset',
    ruleSets: SHARED_RULE_SETS,
    sync: flatSync,
    check: flatCheck,
  },
  {
    id: 'custom-rego',
    title: 'Tradeoff 2: complex policy code',
    tradeoff:
      'One check per visit. A custom Rego rule joins the three conditions, which couples the ' +
      'policy to the data it looks up and is harder to audit.',
    ruleLivesIn: 'Custom Rego: policies/custom.rego',
    files: ['policies/custom.rego', 'src/opa.ts', 'src/checks.ts (singleCheck)'],
    customRego: 'custom',
    ruleSets: SHARED_RULE_SETS,
    sync: flatSync,
    check: singleCheck,
  },
  {
    id: 'graph',
    title: 'Tradeoff 3: data manipulation',
    tradeoff:
      'One request for all visits. The sync has to evaluate the conditions and link a bool_mark ' +
      'node to everything that passes, so the data in Permit is no longer the app data.',
    ruleLivesIn: 'The sync transform and role derivations: graphSync',
    files: ['src/sync.ts (graphSync)', 'src/checks.ts (graphCheck)', 'terraform/main.tf'],
    customRego: 'reset',
    ruleSets: SHARED_RULE_SETS,
    sync: graphSync,
    check: graphCheck,
  },
  {
    id: 'foreign-key',
    title: 'The fix: foreign-key conditions',
    tradeoff:
      'One check per visit, plain synced data, and one resource set whose conditions follow ' +
      'practitioner_id and the diagnosis keys to the synced instances.',
    ruleLivesIn: 'One resource set: allowed_visit',
    files: ['terraform/main.tf (allowed_visit)', 'src/checks.ts (singleCheck)'],
    customRego: 'reset',
    ruleSets: [...SHARED_RULE_SETS, ALLOWED_VISIT_RULE.resource_set],
    sync: async (api, data) => (await flatSync(api, data)) + (await addAllowedVisitRule(api)),
    check: singleCheck,
  },
];

export function findApproach(id: string): Approach | undefined {
  return APPROACHES.find((approach) => approach.id === id);
}

/** What the app needs to run an approach. */
export interface RunContext {
  api: PermitApi;
  permit: Enforcer;
  data: Dataset;
  opaUrl: string;
  apiKey: string;
  /** Waits until the PDP can answer with exactly the rules on these resource sets. */
  waitForPdp?: (ruleSets: readonly string[]) => Promise<void>;
  /** Loads policies/<name>.rego as the custom Rego module. */
  loadRego?: (name: CustomRego) => Promise<void>;
  now?: () => number;
}

export interface RunResult {
  id: ApproachId;
  decisions: VisitDecision[];
  /** Writes to Permit: the clean-up of the previous run, then this approach's data. */
  clearWrites: number;
  syncWrites: number;
  pdpRequests: number;
  syncMs: number;
  checkMs: number;
}

/**
 * Runs one approach from a clean slate: removes what the previous approach wrote, loads the custom
 * Rego module this one needs, syncs its data, waits for the PDP, then checks every visit. The
 * approaches share one environment, so they must run one at a time.
 */
export async function runApproach(ctx: RunContext, approach: Approach): Promise<RunResult> {
  const now = ctx.now ?? Date.now;
  const wait = ctx.waitForPdp ?? ((ruleSets) => waitForPdp(ctx.opaUrl, ctx.apiKey, ruleSets));
  const loadRego =
    ctx.loadRego ??
    (async (name) => loadCustomRego(ctx.opaUrl, ctx.apiKey, await readCustomRego(name)));

  const started = now();
  const clearWrites = await clearExampleData(ctx.api);
  await syncUser(ctx.api);
  await loadRego(approach.customRego);
  const syncWrites = await approach.sync(ctx.api, ctx.data);
  await wait(approach.ruleSets);
  const checked = now();
  const { decisions, pdpRequests } = await approach.check(ctx.permit, ctx.data.Visit);
  return {
    id: approach.id,
    decisions,
    clearWrites,
    syncWrites,
    pdpRequests,
    syncMs: checked - started,
    checkMs: now() - checked,
  };
}
