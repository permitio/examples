// Creates this example's ReBAC policy and demo data in a Permit environment through the API. Safe
// to re-run: what exists is updated to match, and the demo users' roles go back to their starting
// state (so John loses the roles an admin gave him in the app).
// Run: pnpm seed, or the setup service in docker-compose.yml. Needs PERMIT_API_KEY; PERMIT_API_URL
// defaults to https://api.permit.io.
import { pathToFileURL } from 'node:url';
import { Permit, PermitApiError } from 'permitio';
import { TENANT } from '#shared/demo';
import {
  RELATIONSHIP_TUPLES,
  RESOURCE_INSTANCES,
  RESOURCES,
  ROLE_ASSIGNMENTS,
  USERS,
} from '#setup/policy';

/** The parts of the SDK client that setup uses, so tests can pass a fake. */
export type SetupClient = Pick<Permit, 'api'>;
export type Log = (line: string) => void;

const isConflict = (error: unknown): boolean =>
  error instanceof PermitApiError && error.response?.status === 409;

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

async function attempt<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new SetupError(label, error);
  }
}

/**
 * Runs `create`; on a 409 (it exists), runs `update` if there is one, and otherwise keeps the
 * object as it is. Any other failure stops setup.
 */
async function createOrUpdate(
  log: Log,
  label: string,
  create: () => Promise<unknown>,
  update?: () => Promise<unknown>,
): Promise<void> {
  try {
    await create();
    log(`  created  ${label}`);
    return;
  } catch (error) {
    if (!isConflict(error)) throw new SetupError(label, error);
  }
  if (update === undefined) {
    log(`  exists   ${label}`);
    return;
  }
  await attempt(label, update);
  log(`  updated  ${label}`);
}

/**
 * Writes a fact that may exist already. Permit answers 200 or 409 for an existing role assignment
 * or relationship tuple, depending on the version, so both mean the fact is there.
 */
async function ensure(log: Log, label: string, write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (!isConflict(error)) throw new SetupError(label, error);
  }
  log(`  ensured  ${label}`);
}

const assignmentId = (a: {
  user: string;
  role: string;
  resource_instance?: string | null | undefined;
}) => `${a.user} ${a.role} ${a.resource_instance ?? ''}`;

/** Removes the demo users' role assignments that are not in the starting state. */
async function resetRoleAssignments(permit: SetupClient, log: Log): Promise<void> {
  const { api } = permit;
  const wanted = new Set(ROLE_ASSIGNMENTS.map(assignmentId));
  for (const { key } of USERS) {
    // Permit read: the user's current roles in the tenant, on categories included.
    const current = await attempt(`list the roles of ${key}`, () =>
      api.roleAssignments.list({ user: key, tenant: TENANT, perPage: 100 }),
    );
    for (const { user, role, resource_instance } of current) {
      if (wanted.has(assignmentId({ user, role, resource_instance }))) continue;
      const scope = resource_instance ?? TENANT;
      // Permit write: takes back a role the demo gave at runtime.
      await attempt(`unassign ${role} on ${scope} from ${user}`, () =>
        api.roleAssignments.unassign({
          user,
          role,
          tenant: TENANT,
          ...(resource_instance ? { resource_instance } : {}),
        }),
      );
      log(`  removed  role ${role} on ${scope} for ${user}`);
    }
  }
}

export async function runSetup(permit: SetupClient, log: Log): Promise<void> {
  const { api } = permit;

  log('Policy');
  // One at a time, in order: Document's relation and role derivations refer to Category.
  for (const { key, ...resource } of RESOURCES) {
    // Permit write: the resource, its actions, roles, relations and role derivations.
    await createOrUpdate(
      log,
      `resource ${key}`,
      () => api.resources.create({ key, ...resource }),
      () => api.resources.update(key, resource),
    );
  }
  // Permit write: every environment starts with this tenant, so this is a 409 unless it was
  // deleted.
  await createOrUpdate(log, `tenant ${TENANT}`, () =>
    api.tenants.create({ key: TENANT, name: 'Default Tenant' }),
  );

  log('Demo data');
  for (const user of USERS) {
    // Permit write: creates the user, or updates their name.
    await attempt(`user ${user.key}`, () => api.users.sync(user));
    log(`  synced   user ${user.key}`);
  }
  for (const instance of RESOURCE_INSTANCES) {
    // Permit write: the category and document instances.
    await createOrUpdate(log, `instance ${instance.resource}:${instance.key}`, () =>
      api.resourceInstances.create(instance),
    );
  }
  for (const tuple of RELATIONSHIP_TUPLES) {
    // Permit write: Category:<id> is the parent of Document:<id>.
    await ensure(log, `tuple ${tuple.subject} ${tuple.relation} ${tuple.object}`, () =>
      api.relationshipTuples.create(tuple),
    );
  }

  log('Demo roles');
  await resetRoleAssignments(permit, log);
  // One at a time: Permit can answer 409 to concurrent writes for the same user.
  for (const assignment of ROLE_ASSIGNMENTS) {
    // Permit write: the user's role on one category instance.
    await ensure(
      log,
      `role ${assignment.role} on ${assignment.resource_instance} for ${assignment.user}`,
      () => api.roleAssignments.assign(assignment),
    );
  }
}

/**
 * The setup client: writes go straight to Permit's API. The SDK's own logging is off, because it
 * logs every 409 as an error, and a re-run is mostly 409s; failures are reported here instead.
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
  console.log(`Setting up the document manager policy in ${apiUrl}`);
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
