/**
 * The example's Permit policy: the `task` resource, with one action per HTTP method the task API
 * accepts, and the three roles. `applyPolicy` writes it to the environment of the API key; existing
 * objects are updated, so it is safe to re-run.
 */
import type { Permit, ResourceCreate, RoleCreate } from 'permitio';
import { describePermitError, permitStatus } from '@/lib/permit';

export const TASK_RESOURCE: ResourceCreate = {
  key: 'task',
  name: 'Task',
  description: 'A to-do item. Each action is the lowercase HTTP method of /api/tasks.',
  actions: { get: {}, post: {}, put: {}, patch: {}, delete: {} },
};

/** Role keys are case-sensitive and must match the Auth0 role names. */
export const ROLES: RoleCreate[] = [
  {
    key: 'admin',
    name: 'Admin',
    permissions: ['task:get', 'task:post', 'task:put', 'task:patch', 'task:delete'],
  },
  {
    key: 'manager',
    name: 'Manager',
    permissions: ['task:get', 'task:post', 'task:put', 'task:patch'],
  },
  { key: 'viewer', name: 'Viewer', permissions: ['task:get'] },
];

export type Log = (line: string) => void;

/**
 * Creates an object, or updates it when Permit answers 409 (it exists). Other errors are rethrown
 * with the label.
 */
export async function upsert(
  label: string,
  log: Log,
  create: () => Promise<unknown>,
  update: () => Promise<unknown>,
): Promise<void> {
  try {
    await create();
    log(`  created ${label}`);
    return;
  } catch (error) {
    if (permitStatus(error) !== 409) {
      throw new Error(`${label}: ${describePermitError(error)}`, { cause: error });
    }
  }
  try {
    await update();
    log(`  updated ${label}`);
  } catch (error) {
    throw new Error(`${label}: ${describePermitError(error)}`, { cause: error });
  }
}

/** Writes the resource, then the roles that refer to its actions. */
export async function applyPolicy(permit: Permit, log: Log): Promise<void> {
  const resource = TASK_RESOURCE;
  // Permit write: api.resources declares the resource type with its actions.
  await upsert(
    `resource ${resource.key}`,
    log,
    () => permit.api.resources.create(resource),
    () =>
      permit.api.resources.update(resource.key, {
        name: resource.name,
        actions: resource.actions,
        ...(resource.description === undefined ? {} : { description: resource.description }),
      }),
  );
  for (const role of ROLES) {
    // Permit write: api.roles creates each role with its permissions on `task`. Updating sets the
    // permissions to exactly this list.
    await upsert(
      `role ${role.key}`,
      log,
      () => permit.api.roles.create(role),
      () =>
        permit.api.roles.update(role.key, {
          name: role.name,
          ...(role.permissions === undefined ? {} : { permissions: role.permissions }),
        }),
    );
  }
}
