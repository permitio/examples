/** One Rego module as OPA's policy API lists it. */
export interface OpaModule {
  id: string;
  raw: string;
}

export type Fetch = typeof fetch;

/**
 * Reads from the OPA inside the PDP. The PDP lets only its own API key in, so every request sends
 * it as a bearer token.
 */
async function get(opaUrl: string, apiKey: string, path: string, fetchFn: Fetch): Promise<unknown> {
  const response = await fetchFn(`${opaUrl}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw new Error(
      `GET ${opaUrl}${path} answered HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`,
    );
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('result' in body))
    throw new Error(`GET ${opaUrl}${path} answered without a result`);
  return body.result;
}

/** Every Rego module the PDP's OPA has loaded (GET /v1/policies). */
export async function fetchModules(
  opaUrl: string,
  apiKey: string,
  fetchFn: Fetch = fetch,
): Promise<OpaModule[]> {
  const result = await get(opaUrl, apiKey, '/v1/policies', fetchFn);
  if (!Array.isArray(result)) throw new Error('OPA listed the policies in an unknown shape');
  return result.map((entry: unknown) => {
    const { id, raw } = (entry ?? {}) as Partial<OpaModule>;
    if (typeof id !== 'string' || typeof raw !== 'string')
      throw new Error('OPA listed a policy without an id or raw text');
    return { id, raw };
  });
}

/** The PDP's whole data document (GET /v1/data), rules evaluated under `permit` included. */
export async function fetchData(
  opaUrl: string,
  apiKey: string,
  fetchFn: Fetch = fetch,
): Promise<Record<string, unknown>> {
  const result = await get(opaUrl, apiKey, '/v1/data', fetchFn);
  if (typeof result !== 'object' || result === null || Array.isArray(result))
    throw new Error('OPA returned the data in an unknown shape');
  return result as Record<string, unknown>;
}
