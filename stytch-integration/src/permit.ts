import { Permit } from 'permitio';

type Api = Permit['api'];

/** The parts of the Permit SDK the app uses. Tests replace it. */
export interface PermitClient {
  bulkCheck: Permit['bulkCheck'];
  api: {
    users: Pick<
      Api['users'],
      'list' | 'sync' | 'delete' | 'getAssignedRoles' | 'assignRole' | 'unassignRole'
    >;
    tenants: Pick<Api['tenants'], 'list' | 'get' | 'create' | 'update' | 'delete'>;
    roles: Pick<Api['roles'], 'list'>;
  };
}

/**
 * The SDK client. Its own logging is off: the app reports each failure itself, and a 404 the sync
 * expects (a user or tenant that is not there yet) is not an error.
 */
export function createPermit(options: { token: string; apiUrl: string; pdp?: string }): Permit {
  return new Permit({ ...options, log: { level: 'silent' } });
}

/** Permit could not answer or store something. The message says what the app was doing. */
export class PermitCallError extends Error {
  override name = 'PermitCallError';
}

/** The error's message, with the status and body of a Permit API error, on one line. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const response = (err as { response?: { status?: unknown; data?: unknown } }).response;
  const message = (err.message || err.name).replace(/\s+/g, ' ').trim();
  if (response === undefined) return message;
  const body = response.data === undefined ? '' : ` ${JSON.stringify(response.data).slice(0, 500)}`;
  return `${message} (HTTP ${String(response.status)})${body}`;
}

/** Whether Permit's API answered 404 (a PermitApiError): the user or tenant is not there. */
export function isNotFound(err: unknown): boolean {
  return (err as { response?: { status?: unknown } } | null)?.response?.status === 404;
}

/** Runs one Permit call, wrapping any error in a PermitCallError that says what it was for. */
export async function permitCall<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw new PermitCallError(`${what}: ${describeError(err)}`, { cause: err });
  }
}
