import { Permit } from 'permitio';

/** The parts of the SDK client the server uses, so tests can pass a fake. */
export type PermitClient = Pick<Permit, 'check' | 'bulkCheck'>;

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`${name} is not set. Run the app with Docker Compose, or see .env.example.`);
  }
  return value;
}

/**
 * The server's Permit client. Every check goes to the PDP at `PERMIT_PDP_URL`, which answers from
 * the policy it syncs from your Permit environment. The SDK's own logging is off: the server logs
 * each failed check itself, with what it was doing.
 */
export function createPermit(env: NodeJS.ProcessEnv): Permit {
  return new Permit({
    token: required(env, 'PERMIT_API_KEY'),
    pdp: required(env, 'PERMIT_PDP_URL'),
    log: { level: 'silent' },
  });
}
