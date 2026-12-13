import { Permit, PermitApiError } from 'permitio';
import { HttpError } from '#backend/errors';

/** The parts of the SDK client the backend uses, so tests can pass a fake. */
export type PermitClient = Pick<Permit, 'check'> & {
  api: Pick<Permit['api'], 'resourceInstances' | 'roleAssignments'>;
};

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`${name} is not set. Run the app with Docker Compose, or see .env.example.`);
  }
  return value;
}

/**
 * The backend's Permit client. Checks go to the PDP at `PERMIT_PDP_URL`, which answers from the
 * policy it syncs from your Permit environment; writes (order instances and their vendor) go to
 * Permit's API at `PERMIT_API_URL`. The SDK's own logging is off: it logs the 409s the backend
 * expects as errors, and the backend logs each failed call itself.
 */
export function createPermit(env: NodeJS.ProcessEnv): Permit {
  return new Permit({
    token: required(env, 'PERMIT_API_KEY'),
    pdp: required(env, 'PERMIT_PDP_URL'),
    apiUrl: env['PERMIT_API_URL'] || 'https://api.permit.io',
    log: { level: 'silent' },
  });
}

/** The HTTP status of a failed Permit API call, when Permit answered. */
export function permitStatus(error: unknown): number | undefined {
  return error instanceof PermitApiError ? error.response?.status : undefined;
}

/** Logs a failed call to Permit and turns it into a 502 that names the operation. */
export function permitFailure(operation: string, error: unknown): HttpError {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(`Permit could not ${operation}: ${reason}`);
  return new HttpError(502, `Permit could not ${operation}.`);
}

type CheckArgs = Parameters<Permit['check']>;

/** Asks the PDP; a failed call (PDP down, bad key) becomes a 502 that says what was asked. */
export async function isAllowed(
  permit: PermitClient,
  user: CheckArgs[0],
  action: string,
  resource: Exclude<CheckArgs[2], string>,
): Promise<boolean> {
  try {
    return await permit.check(user, action, resource);
  } catch (error) {
    throw permitFailure(`check ${action} on ${resource.type}`, error);
  }
}
