import type { Operation } from '@/lib/access';

export type Decision = 'permitted' | 'not-permitted';

/**
 * Asks the app's API whether the signed-in user may take `operation` on blogs. Throws with the
 * API's explanation when there is no decision (a bad request, or no answer from the PDP).
 */
export async function askPermission(
  operation: Operation,
  fetcher: typeof fetch = fetch,
): Promise<Decision> {
  const response = await fetcher(`/api/getPermissions.json?operation=${operation}`);
  const body: unknown = await response.json().catch(() => undefined);
  if (typeof body === 'object' && body !== null) {
    if ('status' in body && (body.status === 'permitted' || body.status === 'not-permitted')) {
      return body.status;
    }
    if ('problem' in body) throw new Error(String(body.problem));
  }
  throw new Error(`unexpected answer from the API (HTTP ${response.status})`);
}
