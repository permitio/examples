/**
 * The example's Permit policy and demo users, as in the Cypress blog post: the `Task` resource with
 * one action per HTTP method of /api/tasks, four roles, and one user per role. On top of the posts'
 * roles, an ABAC rule from the old repo's next-abac-tutorial branch: paid users may edit, tick and
 * delete the tasks they own. `applyPolicy` writes it all to the environment of the API key; what
 * exists is updated, so it is safe to re-run.
 */
import type {
  ConditionSetCreate,
  ConditionSetRuleCreate,
  Permit,
  ResourceAttributeCreate,
  ResourceCreate,
  RoleCreate,
} from 'permitio';
import { TENANT } from '@/lib/config';
import { describePermitError, permitStatus } from '@/lib/permit';

/** The resource key the app checks, `Task` as in the post. Keys are case-sensitive. */
export const RESOURCE_KEY = 'Task';

export const TASK_RESOURCE: ResourceCreate = {
  key: RESOURCE_KEY,
  name: 'Task',
  description: 'A to-do item. Each action is the lowercase HTTP method of /api/tasks.',
  actions: { get: {}, post: {}, put: {}, patch: {}, delete: {} },
  attributes: { owner: { type: 'string', description: 'The key of the user who added the task' } },
};

/** User attributes live on Permit's built-in `__user` resource. */
export const USER_RESOURCE = '__user';
export const PAID_ATTRIBUTE: ResourceAttributeCreate = {
  key: 'paid',
  type: 'bool',
  description: 'Whether the user pays for the app',
};

/** The actions a paid user may take on a task they own, whatever their role. */
export const OWNER_ACTIONS = ['put', 'patch', 'delete'] as const;

/** ABAC: the users whose `paid` attribute is true, and the tasks whose owner is the user. */
export const CONDITION_SETS: ConditionSetCreate[] = [
  {
    key: 'paid_users',
    name: 'Paid users',
    type: 'userset',
    conditions: { allOf: [{ allOf: [{ 'user.paid': { equals: true } }] }] },
  },
  {
    key: 'own_tasks',
    name: 'Own tasks',
    type: 'resourceset',
    resource_id: RESOURCE_KEY,
    conditions: { allOf: [{ allOf: [{ 'resource.owner': { equals: { ref: 'user.key' } } }] }] },
  },
];

export const CONDITION_SET_RULES: ConditionSetRuleCreate[] = OWNER_ACTIONS.map((action) => ({
  user_set: 'paid_users',
  permission: `${RESOURCE_KEY}:${action}`,
  resource_set: 'own_tasks',
}));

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
  paid: boolean;
}

/**
 * One user per role, with the keys and names of the post's Users screen, none of them paid. Then
 * two paid editors, as the next-abac-tutorial branch's paid users: each may change only their own
 * tasks.
 */
export const DEMO_USERS: DemoUser[] = [
  {
    key: 'admin@permit-todo.app',
    first_name: 'Thor',
    last_name: 'Admin',
    role: 'admin',
    paid: false,
  },
  {
    key: 'editor@permit-todo.app',
    first_name: 'Donkey',
    last_name: 'Editor',
    role: 'editor',
    paid: false,
  },
  {
    key: 'moderator@permit-todo.app',
    first_name: 'Goal',
    last_name: 'Moderator',
    role: 'moderator',
    paid: false,
  },
  {
    key: 'viewer@permit-todo.app',
    first_name: 'Equal',
    last_name: 'Viewer',
    role: 'user',
    paid: false,
  },
  {
    key: 'penny@permit-todo.app',
    first_name: 'Penny',
    last_name: 'Paid',
    role: 'editor',
    paid: true,
  },
  {
    key: 'percy@permit-todo.app',
    first_name: 'Percy',
    last_name: 'Paid',
    role: 'editor',
    paid: true,
  },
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

/**
 * Writes the user attribute and the resource, then the roles that refer to its actions, the ABAC
 * condition sets and rules, then the users with their attribute and role.
 */
export async function applyPolicy(permit: Permit, log: Log): Promise<void> {
  // Permit write: declares the user attribute the paid-users user set reads.
  await upsert(
    `user attribute ${PAID_ATTRIBUTE.key}`,
    log,
    () => permit.api.resourceAttributes.create(USER_RESOURCE, PAID_ATTRIBUTE),
    () =>
      permit.api.resourceAttributes.update(USER_RESOURCE, PAID_ATTRIBUTE.key, {
        type: PAID_ATTRIBUTE.type,
        ...(PAID_ATTRIBUTE.description === undefined
          ? {}
          : { description: PAID_ATTRIBUTE.description }),
      }),
  );
  const resource = TASK_RESOURCE;
  // Permit write: api.resources declares the resource type with its actions and attributes.
  await upsert(
    `resource ${resource.key}`,
    log,
    () => permit.api.resources.create(resource),
    () =>
      permit.api.resources.update(resource.key, {
        name: resource.name,
        actions: resource.actions,
        ...(resource.attributes === undefined ? {} : { attributes: resource.attributes }),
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
  for (const set of CONDITION_SETS) {
    // Permit write: the ABAC user set and resource set. Updating sets their conditions.
    await upsert(
      `condition set ${set.key}`,
      log,
      () => permit.api.conditionSets.create(set),
      () =>
        permit.api.conditionSets.update(set.key, {
          name: set.name,
          ...(set.conditions === undefined ? {} : { conditions: set.conditions }),
        }),
    );
  }
  for (const rule of CONDITION_SET_RULES) {
    const label = `rule ${rule.user_set} may ${rule.permission} on ${rule.resource_set}`;
    try {
      // Permit write: grants the user set a permission on the resource set. A rule has nothing
      // to update, so 409 (it exists) leaves it as it is.
      await permit.api.conditionSetRules.create(rule);
      log(`  created ${label}`);
    } catch (error) {
      if (permitStatus(error) !== 409) throw failure(label, error);
      log(`  kept ${label}`);
    }
  }
  for (const user of DEMO_USERS) {
    const label = `user ${user.key} (${user.role})`;
    try {
      // Permit write: api.users.sync creates the user or updates its names and attributes.
      await permit.api.users.sync({
        key: user.key,
        email: user.key,
        first_name: user.first_name,
        last_name: user.last_name,
        attributes: { paid: user.paid },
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
