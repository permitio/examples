import type { Fetch } from '#src/opa';

/** The PDP did not reach the expected state before the wait ran out. */
export class PdpNotReadyError extends Error {
  override name = 'PdpNotReadyError';
}

export interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
}

const DEFAULT_WAIT: WaitOptions = { timeoutMs: 60_000, intervalMs: 500 };

/** The resource sets terraform/main.tf gives the `user` role a rule on. */
export const SHARED_RULE_SETS = [
  'advertised_practitioner',
  'non_consealed_diagnosis',
  'non_consealed_visit',
];

/**
 * The resource sets the PDP holds a rule on for the `user` role (`__autogen_user`), sorted. Reads
 * the data Permit sends the PDP, which the PDP's OPA serves at /v1/data.
 */
export async function ruleSetsInPdp(
  opaUrl: string,
  apiKey: string,
  fetchImpl: Fetch = fetch,
): Promise<string[]> {
  const url = new URL('/v1/data/condition_set_rules/__autogen_user', opaUrl);
  const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!response.ok)
    throw new Error(`Reading the PDP's rules from its OPA failed: HTTP ${response.status}`);
  const body = (await response.json()) as { result?: Record<string, unknown> };
  // A deleted rule stays behind as an empty object, such as "allowed_visit": {}.
  return Object.entries(body.result ?? {})
    .filter(([, grants]) => typeof grants === 'object' && grants && Object.keys(grants).length > 0)
    .map(([set]) => set)
    .toSorted();
}

/**
 * A condition set key as Permit names its Rego module: `non_consealed_visit` ->
 * `non_5fconsealed_5fvisit`.
 */
export function encodeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9]/g, (c) => `_${c.charCodeAt(0).toString(16)}`);
}

/** The user set of the `user` role, whose rules the approaches use. */
const USER_SET = '__autogen_user';

async function opaGet(opaUrl: string, apiKey: string, path: string, fetchImpl: Fetch) {
  return fetchImpl(new URL(path, opaUrl), { headers: { Authorization: `Bearer ${apiKey}` } });
}

/**
 * What the PDP still lacks before it can answer an approach's checks: the generated Rego module of
 * each condition set, the rules on exactly `ruleSets`, and the `user` role of fga_user. Empty when
 * it is ready. The module and the rule of a new set reach the PDP separately, the module last.
 */
export async function missingInPdp(
  opaUrl: string,
  apiKey: string,
  ruleSets: readonly string[],
  fetchImpl: Fetch = fetch,
): Promise<string[]> {
  const missing: string[] = [];
  for (const set of [USER_SET, ...ruleSets]) {
    const id = `permit/generated/conditionset/${encodeKey(set)}.rego`;
    const response = await opaGet(opaUrl, apiKey, `/v1/policies/${id}`, fetchImpl);
    if (response.status === 404) missing.push(`the Rego module ${id}`);
    else if (!response.ok)
      throw new Error(`Reading ${id} from the PDP's OPA failed: HTTP ${response.status}`);
  }
  const want = ruleSets.toSorted();
  const sets = await ruleSetsInPdp(opaUrl, apiKey, fetchImpl);
  if (sets.length !== want.length || sets.some((set, i) => set !== want[i]))
    missing.push(`rules on exactly [${want.join(', ')}] (it has [${sets.join(', ')}])`);
  const response = await opaGet(opaUrl, apiKey, '/v1/data/role_assignments', fetchImpl);
  if (!response.ok)
    throw new Error(`Reading the PDP's role assignments failed: HTTP ${response.status}`);
  const body = (await response.json()) as {
    result?: Record<string, Record<string, string[]> | undefined>;
  };
  if (!body.result?.['user:fga_user']?.['__tenant:default']?.includes('user'))
    missing.push('the user role of fga_user');
  return missing;
}

/**
 * Waits until the PDP can answer an approach's checks (see missingInPdp). Facts (instances,
 * relationships, role assignments) are usually there already: the app writes them through the PDP,
 * which answers once it has them. Policy, such as a rule the foreign-key approach adds or removes,
 * reaches the PDP a few seconds after Permit stores it.
 */
export async function waitForPdp(
  opaUrl: string,
  apiKey: string,
  ruleSets: readonly string[],
  { timeoutMs, intervalMs }: WaitOptions = DEFAULT_WAIT,
  fetchImpl: Fetch = fetch,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let seen: string;
    try {
      const missing = await missingInPdp(opaUrl, apiKey, ruleSets, fetchImpl);
      if (missing.length === 0) return;
      seen = `it lacks ${missing.join('; ')}`;
    } catch (err) {
      seen = err instanceof Error ? err.message : String(err);
    }
    if (Date.now() >= deadline)
      throw new PdpNotReadyError(
        `The PDP was not ready within ${timeoutMs / 1000} s: ${seen}. Check that setup ran ` +
          'against the environment of PERMIT_API_KEY.',
      );
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
