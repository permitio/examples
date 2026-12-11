// Creates this example's policy and demo users in a Permit environment through the API. Safe to
// re-run: a 409 on create means the object exists, and it is updated to match instead.
// Run: pnpm seed, or the setup service in docker-compose.yml. Needs PERMIT_API_KEY; PERMIT_API_URL
// defaults to https://api.permit.io.
import { pathToFileURL } from 'node:url';
import { Permit, PermitApiError } from 'permitio';
import { DEMO_USERS, TENANT } from '#shared/demo';
import { RESOURCES, ROLES } from '#setup/policy';

/** The parts of the SDK client that setup uses, so tests can pass a fake. */
export type SetupClient = Pick<Permit, 'api'>;
export type Log = (line: string) => void;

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

/**
 * Runs `create`; on a 409 (it exists), runs `update` if there is one. Any other failure stops
 * setup. `done` names what a successful `create` did, for the log.
 */
async function write(
  log: Log,
  label: string,
  create: () => Promise<unknown>,
  { update, done = 'created' }: { update?: () => Promise<unknown>; done?: string } = {},
): Promise<void> {
  let outcome = done;
  try {
    await create();
  } catch (error) {
    if (statusOf(error) !== 409) throw new SetupError(label, error);
    try {
      if (update) await update();
    } catch (updateError) {
      throw new SetupError(label, updateError);
    }
    outcome = update ? 'updated' : 'exists';
  }
  log(`  ${outcome.padEnd(8)} ${label}`);
}

export async function runSetup(permit: SetupClient, log: Log): Promise<void> {
  const { api } = permit;

  log('Policy');
  for (const resource of RESOURCES) {
    // Permit write: declares the resource and its actions.
    await write(log, `resource ${resource.key}`, () => api.resources.create(resource), {
      update: () => api.resources.update(resource.key, { actions: resource.actions }),
    });
  }
  for (const role of ROLES) {
    // Permit write: the role and the permissions it grants. A new environment already has an
    // `admin` role, which this updates.
    await write(log, `role ${role.key}`, () => api.roles.create(role), {
      update: () => api.roles.update(role.key, { name: role.name, permissions: role.permissions }),
    });
  }
  // Permit write: every environment starts with this tenant, so this is a 409 unless it was
  // deleted.
  await write(log, `tenant ${TENANT}`, () =>
    api.tenants.create({ key: TENANT, name: 'Default Tenant' }),
  );

  log('Demo users');
  for (const { key, role } of DEMO_USERS) {
    // Permit write: creates the user, or leaves it as it is.
    await write(log, `user ${key}`, () => api.users.sync({ key }), { done: 'synced' });
    // Permit write: the user's role in the tenant.
    await write(
      log,
      `role ${role} for ${key}`,
      () => api.roleAssignments.assign({ user: key, role, tenant: TENANT }),
      { done: 'assigned' },
    );
  }
}

/**
 * The setup client: writes go straight to Permit's API. The SDK's own logging is off, because it
 * logs every 409 as an error, and a re-run is all 409s; failures are reported here instead.
 */
export function setupClient(env: NodeJS.ProcessEnv): Permit {
  const token = env['PERMIT_API_KEY'];
  if (!token) {
    throw new Error(
      'PERMIT_API_KEY is not set. Copy .env.example to .env and put your environment key in it.',
    );
  }
  const apiUrl = env['PERMIT_API_URL'] || 'https://api.permit.io';
  return new Permit({ token, apiUrl, log: { level: 'silent' } });
}

async function main(): Promise<void> {
  const permit = setupClient(process.env);
  const { apiUrl } = permit.config;
  console.log(`Setting up the food delivery policy in ${apiUrl}`);
  try {
    await runSetup(permit, (line) => console.log(line));
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}\n` +
        `Check that ${apiUrl} is reachable and that PERMIT_API_KEY is an environment key there.`,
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
