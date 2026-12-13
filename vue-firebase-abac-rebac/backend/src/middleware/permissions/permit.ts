import { Permit } from 'permitio';
import { HttpError } from '#backend/errors';

/** The parts of the SDK client the backend uses, so tests can pass a fake. */
export interface PermitClient {
  check: Permit['check'];
  api: {
    users: Pick<Permit['api']['users'], 'sync' | 'getAssignedRoles'>;
    roleAssignments: Pick<Permit['api']['roleAssignments'], 'assign'>;
    resourceInstances: Pick<Permit['api']['resourceInstances'], 'create'>;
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
 * The backend's Permit client. Checks go to the PDP at `PERMIT_PDP_URL`, which answers from the
 * policy it syncs from your Permit environment; user syncs and the order instances go to Permit's
 * API at `PERMIT_API_URL`. The SDK's own logging is off: the backend logs failed calls itself.
 */
export function createPermit(env: NodeJS.ProcessEnv): Permit {
  return new Permit({
    token: required(env, 'PERMIT_API_KEY'),
    pdp: required(env, 'PERMIT_PDP_URL'),
    apiUrl: env['PERMIT_API_URL'] || 'https://api.permit.io',
    log: { level: 'silent' },
  });
}

/**
 * Runs one call to Permit. A failed call (PDP down, bad key) becomes a 502 that says what the
 * backend was doing, so the UI shows that rather than a deny.
 */
export async function askPermit<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Permit could not ${what}: ${reason}`);
    throw new HttpError(502, `Permit could not ${what}.`);
  }
}
