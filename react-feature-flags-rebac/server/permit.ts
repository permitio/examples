// The server's Permit client (the post's permitInstance.js). Checks go to the PDP at
// PERMIT_PDP_URL, which answers from the policy and relationships it syncs from your Permit
// environment. Writes (new documents, new members) go to Permit's API at PERMIT_API_URL.
import { setTimeout as sleep } from 'node:timers/promises';
import { Permit, PermitApiError } from 'permitio';
import { HttpError } from '#server/errors';

type Api = Permit['api'];

/** The parts of the SDK client the server uses, so tests can pass a fake. */
export interface PermitClient {
  check: Permit['check'];
  bulkCheck: Permit['bulkCheck'];
  api: {
    resourceInstances: Pick<Api['resourceInstances'], 'create'>;
    relationshipTuples: Pick<Api['relationshipTuples'], 'create'>;
    roleAssignments: Pick<Api['roleAssignments'], 'assign'>;
  };
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`${name} is not set. Run the app with Docker Compose, or see .env.example.`);
  }
  return value;
}

/**
 * `throwOnError` makes a failed check (PDP down, bad key) throw instead of answering false, so the
 * API can say Permit is unreachable rather than deny. The SDK's own logging is off: the server logs
 * each failure itself, with what it was doing.
 */
export function createPermit(env: NodeJS.ProcessEnv): Permit {
  return new Permit({
    token: required(env, 'PERMIT_API_KEY'),
    pdp: required(env, 'PERMIT_PDP_URL'),
    apiUrl: env['PERMIT_API_URL'] || 'https://api.permit.io',
    throwOnError: true,
    log: { level: 'silent' },
  });
}

/** Asks the PDP; a failed call becomes a 502 that says what was asked. */
export async function isAllowed(
  permit: PermitClient,
  user: string,
  action: string,
  resource: string,
): Promise<boolean> {
  try {
    // Permit check: may `user` do `action` on this instance, through a role on it or derived
    // from a role on its parent?
    return await permit.check(user, action, resource);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Permit could not check ${action} on ${resource} for ${user}: ${reason}`);
    throw new HttpError(502, `Permit could not check ${action} on ${resource}.`);
  }
}

export interface WaitOptions {
  timeoutMs?: number;
  intervalMs?: number;
}

/**
 * Waits until the PDP allows `action` on `resource` for `user`: a write to Permit's API reaches the
 * PDP a moment later, and the UI reloads its permissions right after the write. Fails with a 504
 * when the PDP has not caught up in time.
 */
export async function waitUntilAllowed(
  permit: PermitClient,
  user: string,
  action: string,
  resource: string,
  { timeoutMs = 15_000, intervalMs = 250 }: WaitOptions = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await isAllowed(permit, user, action, resource))) {
    if (Date.now() >= deadline) {
      throw new HttpError(
        504,
        `Permit saved the change, but the PDP did not allow ${action} on ${resource} for ` +
          `${user} within ${timeoutMs / 1000} s. Try again in a moment.`,
      );
    }
    await sleep(intervalMs);
  }
}

/**
 * Runs one write to Permit's API; a failure becomes a 502 that names the write. With
 * `conflictIsDone`, a 409 (the fact exists already) counts as done.
 */
export async function writeToPermit(
  label: string,
  write: () => Promise<unknown>,
  { conflictIsDone = false } = {},
): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (conflictIsDone && error instanceof PermitApiError && error.response?.status === 409) return;
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Permit could not ${label}: ${reason}`);
    throw new HttpError(502, `Permit could not ${label}.`);
  }
}
