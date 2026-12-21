import { readFile } from 'node:fs/promises';

/** The two versions of Permit's custom Rego module this example switches between. */
export type CustomRego = 'reset' | 'custom';

/** The module id Permit's policy gives custom/root.rego in the PDP's OPA. */
export const CUSTOM_POLICY_ID = 'custom/root.rego';

export type Fetch = typeof fetch;

export function readCustomRego(name: CustomRego): Promise<string> {
  return readFile(new URL(`../policies/${name}.rego`, import.meta.url), 'utf8');
}

/**
 * Replaces the custom Rego module (`package permit.custom`) in the PDP's OPA. Permit ORs its
 * `allow` into every decision, so `custom.rego` adds the complex rule and `reset.rego` takes it
 * out.
 *
 * This writes to the OPA directly, as the original demo did, so the module lasts only until the PDP
 * restarts or reloads its policy from Permit. In a real deployment the module lives in the
 * environment's GitOps policy repository instead.
 */
export async function loadCustomRego(
  opaUrl: string,
  apiKey: string,
  rego: string,
  fetchImpl: Fetch = fetch,
): Promise<void> {
  const url = new URL(`/v1/policies/${CUSTOM_POLICY_ID}`, opaUrl);
  const response = await fetchImpl(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain', Authorization: `Bearer ${apiKey}` },
    body: rego,
  });
  if (!response.ok)
    throw new Error(
      `Loading the custom Rego into the PDP's OPA at ${url.origin} failed: HTTP ` +
        `${response.status} ${(await response.text()).slice(0, 300)}`,
    );
}
