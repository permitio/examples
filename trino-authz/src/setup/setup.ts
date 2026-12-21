import { PermitApiError } from 'permitio';
import { permit } from '@/lib/permit';
import { resources, roleAssignments, roles, TENANT, users } from '@/setup/policy';

/**
 * Writes the policy and the demo users in `setup/policy.ts` to the Permit environment of
 * `PERMIT_API_KEY`. Safe to re-run: resources and roles are updated to match, and the demo users'
 * role assignments go back to the ones in policy.ts.
 */

export type Log = (line: string) => void;

async function attempt<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new Error(`Could not ${label}`, { cause: error });
  }
}

function isConflict(error: unknown): boolean {
  return error instanceof PermitApiError && error.response?.status === 409;
}

/** Creates the object, or updates it when Permit answers 409 because it exists already. */
async function createOrUpdate(
  label: string,
  create: () => Promise<unknown>,
  update: () => Promise<unknown>,
  log: Log,
): Promise<void> {
  try {
    await create();
    log(`created ${label}`);
    return;
  } catch (error) {
    if (!isConflict(error)) throw new Error(`Could not create ${label}`, { cause: error });
  }
  await attempt(`update ${label}`, update);
  log(`updated ${label}`);
}

const assignmentId = (a: { user: string; role: string }) => `${a.user} ${a.role}`;

/** Removes the demo users' role assignments that are not in policy.ts. */
async function resetRoleAssignments(log: Log): Promise<void> {
  const api = permit().api;
  const wanted = new Set(roleAssignments.map(assignmentId));
  for (const { key } of users) {
    const current = await attempt(`list the role assignments of ${key}`, () =>
      api.roleAssignments.list({ user: key, tenant: TENANT, perPage: 100 }),
    );
    for (const { user, role } of current) {
      if (wanted.has(assignmentId({ user, role }))) continue;
      await attempt(`unassign ${role} from ${user}`, () =>
        api.roleAssignments.unassign({ user, role, tenant: TENANT }),
      );
      log(`unassigned ${role} from ${user}`);
    }
  }
}

export async function runSetup(log: Log): Promise<void> {
  const api = permit().api;

  // Resources before roles: a role's permissions refer to the resources' actions.
  for (const { key, ...resource } of resources) {
    await createOrUpdate(
      `resource ${key}`,
      () => api.resources.create({ key, ...resource }),
      () => api.resources.update(key, resource),
      log,
    );
  }
  // An update replaces the role's permissions with the ones in policy.ts. New environments come
  // with empty admin, editor and viewer roles, so these usually update.
  for (const role of roles) {
    await createOrUpdate(
      `role ${role.key}`,
      () => api.roles.create(role),
      () =>
        api.roles.update(role.key, {
          name: role.name,
          description: role.description ?? '',
          permissions: role.permissions ?? [],
        }),
      log,
    );
  }
  for (const user of users) {
    await attempt(`sync user ${user.key}`, () => api.users.sync(user));
    log(`synced user ${user.key}`);
  }
  await resetRoleAssignments(log);
  // A 409 here means the assignment exists already.
  for (const assignment of roleAssignments) {
    const label = `role ${assignment.role} for ${assignment.user}`;
    try {
      await api.roleAssignments.assign(assignment);
    } catch (error) {
      if (!isConflict(error)) throw new Error(`Could not assign ${label}`, { cause: error });
    }
    log(`ensured ${label}`);
  }
}

/**
 * One line for a failed setup, with the causes Permit gave. It stops at a Permit API error, whose
 * own cause is the same failure again.
 */
export function describeError(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current !== undefined) {
    if (current instanceof PermitApiError) {
      const status = current.response?.status;
      const body = current.response?.data;
      parts.push(`${current.message} (${status ?? 'no response'}: ${JSON.stringify(body)})`);
      break;
    }
    parts.push(current instanceof Error ? current.message : String(current));
    current = current instanceof Error ? current.cause : undefined;
  }
  return parts.join(': ');
}
