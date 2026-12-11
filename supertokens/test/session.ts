import { vi } from 'vitest';

/**
 * Stands in for SuperTokens' session lookup, the boundary between the API routes and SuperTokens. A
 * test file swaps it in with:
 *
 *     vi.mock('supertokens-node/recipe/session', async (importOriginal) =>
 *       (await import('#test/session')).withFakeSession(await importOriginal()),
 *     );
 */

export const getSession = vi.fn<(req: unknown, res: unknown) => Promise<unknown>>();

export function withFakeSession<T extends object>(actual: T): T {
  return { ...actual, getSession };
}

/** The request carries a valid session for `userId`. */
export function signedInAs(userId: string): void {
  getSession.mockReset().mockResolvedValue({ getUserId: () => userId });
}

/** SuperTokens refuses the request's session (none, expired or forged) with this error. */
export function signedOut(error: unknown): void {
  getSession.mockReset().mockRejectedValue(error);
}
