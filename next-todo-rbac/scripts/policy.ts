/**
 * The example's Permit policy and demo users, as in the Cypress blog post: the `Task` resource with
 * one action per HTTP method of /api/tasks, four roles, and one user per role. `applyPolicy` writes
 * it all to the environment of the API key; what exists is updated, so it is safe to re-run.
 */
import type { Permit, ResourceCreate, RoleCreate } from 'permitio';
import { TENANT } from '@/lib/config';
import { describePermitError, permitStatus } from '@/lib/permit';

/** The resource key the app checks, `Task` as in the post. Keys are case-sensitive. */
export const RESOURCE_KEY = 'Task';

export const TASK_RESOURCE: ResourceCreate = {
  key: RESOURCE_KEY,
  name: 'Task',
  description: 'A to-do item. Each action is the lowercase HTTP method of /api/tasks.',
  actions: { get: {}, post: {}, put: {}, patch: {}, delete: {} },
};

/**
 * The post's table: create (post) is for admin and editor, update (put) for admin and moderator,
 * mark (patch) for admin and user, delete for admin only, and every role may read (get).
 */
export const ROLES: RoleCreate[] = [
  {
    key: 'admin',
    name: 'Admin',
    permissions: ['Task:get', 'Task:post', 'Task:put', 'Task:patch', 'Task:delete'],
  },
  { key: 'editor', name: 'Editor', permissions: ['Task:get', 'Task:post'] },
  { key: 'moderator', name: 'Moderator', permissions: ['Task:get', 'Task:put'] },
  { key: 'user', name: 'User', permissions: ['Task:get', 'Task:patch'] },
];

export interface DemoUser {
  key: string;
  first_name: string;
  last_name: string;
  role: string;
}

/** One user per role, with the keys and names of the post's Users screen. */
export const DEMO_USERS: DemoUser[] = [
  { key: 'admin@permit-todo.app', first_name: 'Thor', last_name: 'Admin', role: 'admin' },
  { key: 'editor@permit-todo.app', first_name: 'Donkey', last_name: 'Editor', role: 'editor' },
  {
    key: 'moderator@permit-todo.app',
    first_name: 'Goal',
    last_name: 'Moderator',
    role: 'moderator',
  },
  { key: 'viewer@permit-todo.app', first_name: 'Equal', last_name: 'Viewer', role: 'user' },
];

export type Log = (line: string) => void;

function failure(label: string, error: unknown): Error {
  return new Error(`${label}: ${describePermitError(error)}`, { cause: error });
}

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
    if (permitStatus(error) !== 409) throw failure(label, error);
  }
  try {
    await update();
    log(`  updated ${label}`);
  } catch (error) {
    throw failure(label, error);
  }
}

/** Writes the resource, then the roles that refer to its actions, then the users and roles. */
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
    // Permit write: api.roles creates each role with its permissions on `Task`. Updating sets the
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
  for (const user of DEMO_USERS) {
    const label = `user ${user.key} (${user.role})`;
    try {
      // Permit write: api.users.sync creates the user or updates its names.
      await permit.api.users.sync({
        key: user.key,
        email: user.key,
        first_name: user.first_name,
        last_name: user.last_name,
      });
    } catch (error) {
      throw failure(label, error);
    }
    try {
      // Permit write: the user's role in the default tenant. 409 means it is assigned already.
      await permit.api.users.assignRole({ user: user.key, role: user.role, tenant: TENANT });
    } catch (error) {
      if (permitStatus(error) !== 409) throw failure(label, error);
    }
    log(`  synced ${label}`);
  }
}
