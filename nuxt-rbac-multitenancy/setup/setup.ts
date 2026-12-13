// Creates this example's policy and demo users in a Permit environment through the API. Safe to
// re-run: a 409 on create means the object exists, and it is updated to match instead.
// Run: pnpm seed, or the setup service in docker-compose.yml. Needs NUXT_PERMIT_TOKEN;
// NUXT_PERMIT_API_URL defaults to https://api.permit.io.
import { pathToFileURL } from 'node:url';
import { Permit, PermitApiError } from 'permitio';
import { PERSONAS } from '#shared/demo';
import { RESOURCES, ROLE_PERMISSIONS, TENANTS } from '#setup/policy';

/** The parts of the SDK client that setup uses, so tests can pass a fake. */
export type SetupClient = Pick<Permit, 'api'>;
export type Log = (line: string) => void;
type Outcome = 'created' | 'updated' | 'synced' | 'assigned' | 'exists';

function statusOf(error: unknown): number | undefined {
  return error instanceof PermitApiError ? error.response?.status : undefined;
}

/** A failed setup step: names the object, keeps the API's explanation, and the SDK's error. */
export class SetupError extends Error {
  constructor(label: string, cause: unknown) {
    const detail = cause instanceof PermitApiError ? cause.response?.data : undefined;
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`${label}: ${reason}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`, {
      cause,
    });
    this.name = 'SetupError';
  }
}

/** Creates an object; on a 409, updates it to match. */
async function write(
  log: Log,
  label: string,
  create: () => Promise<unknown>,
  update: () => Promise<unknown>,
): Promise<void> {
  let outcome: Outcome;
  try {
    await create();
    outcome = 'created';
  } catch (error) {
    if (statusOf(error) !== 409) throw new SetupError(label, error);
    try {
      await update();
    } catch (updateError) {
      throw new SetupError(label, updateError);
    }
    outcome = 'updated';
  }
  log(`  ${outcome.padEnd(8)} ${label}`);
}

/**
 * Runs a call that is safe to repeat (a user sync, a role assignment), logging it as `verb`. A 409
 * means it was done already.
 */
async function apply(
  log: Log,
  label: string,
  call: () => Promise<unknown>,
  verb: 'synced' | 'assigned',
): Promise<void> {
  let outcome: Outcome;
  try {
    await call();
    outcome = verb;
  } catch (error) {
    if (statusOf(error) !== 409) throw new SetupError(label, error);
    outcome = 'exists';
  }
  log(`  ${outcome.padEnd(8)} ${label}`);
}

export async function runSetup(permit: SetupClient, log: Log): Promise<void> {
  const { api } = permit;

  log('Policy');
  for (const resource of RESOURCES) {
    // Permit write: declares the resource with its actions.
    await write(
      log,
      `resource ${resource.key}`,
      () => api.resources.create(resource),
      () => api.resources.update(resource.key, { name: resource.name, actions: resource.actions }),
    );
  }
  for (const role of ROLE_PERMISSIONS) {
    // Permit write: the role and the permissions it grants in each city where a user holds it.
    await write(
      log,
      `role ${role.key}`,
      () => api.roles.create(role),
      () => api.roles.update(role.key, { name: role.name, permissions: role.permissions }),
    );
  }
  for (const tenant of TENANTS) {
    // Permit write: one tenant per city.
    await write(
      log,
      `tenant ${tenant.key}`,
      () => api.tenants.create(tenant),
      () => api.tenants.update(tenant.key, { name: tenant.name }),
    );
  }

  log('Demo users');
  for (const persona of PERSONAS) {
    // Permit write: creates the user, or leaves the one Permit has.
    await apply(log, `user ${persona.key}`, () => api.users.sync({ key: persona.key }), 'synced');
    for (const { role, tenant } of persona.roles) {
      await apply(
        log,
        `role ${role} for ${persona.key} in ${tenant}`,
        // Permit write: the user's role in one city.
        () => api.roleAssignments.assign({ user: persona.key, role, tenant }),
        'assigned',
      );
    }
  }
}

/**
 * The setup client: writes go straight to Permit's API. The SDK's own logging is off, because it
 * logs every 409 as an error, and a re-run is all 409s; failures are reported here instead.
 */
export function setupClient(env: NodeJS.ProcessEnv): Permit {
  const token = env['NUXT_PERMIT_TOKEN'];
  if (!token) {
    throw new Error(
      'NUXT_PERMIT_TOKEN is not set. Copy .env.example to .env and put your environment key in it.',
    );
  }
  const apiUrl = env['NUXT_PERMIT_API_URL'] || 'https://api.permit.io';
  return new Permit({ token, apiUrl, log: { level: 'silent' } });
}

async function main(): Promise<void> {
  const permit = setupClient(process.env);
  const { apiUrl } = permit.config;
  console.log(`Setting up the multi-tenant RBAC policy in ${apiUrl}`);
  try {
    await runSetup(permit, (line) => console.log(line));
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}\n` +
        `Check that ${apiUrl} is reachable and that NUXT_PERMIT_TOKEN is an environment key there.`,
      { cause: error },
    );
  }
  console.log('Done.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
