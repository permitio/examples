/**
 * The blog post's Permit policy, as data: the `Blog` resource with read, update and delete, the
 * Admin and Employee roles, and the `blog-tenant` tenant. `applyPolicy` writes it to the
 * environment of the API key; existing objects are updated, so it is safe to re-run.
 */
import type { Permit, ResourceCreate, RoleCreate, TenantCreate } from 'permitio';
import type { User } from '@/lib/access';
import { RESOURCE, TENANT } from '@/lib/config';
import { describePermitError, permitStatus } from '@/lib/permit';

export const BLOG_RESOURCE: ResourceCreate = {
  key: RESOURCE,
  name: 'Blog',
  description: 'A blog post of the Astro example.',
  actions: { read: {}, update: {}, delete: {} },
};

export const ROLES: RoleCreate[] = [
  {
    key: 'admin',
    name: 'Admin',
    description: 'Reads, renames and deletes blogs.',
    permissions: [`${RESOURCE}:read`, `${RESOURCE}:update`, `${RESOURCE}:delete`],
  },
  {
    key: 'employee',
    name: 'Employee',
    description: 'Reads blogs.',
    permissions: [`${RESOURCE}:read`],
  },
];

export const BLOG_TENANT: TenantCreate = {
  key: TENANT,
  name: 'Blog tenant',
  description: 'The tenant of the Astro example.',
};

/** The role a new user starts with, as in the blog post: an employee may only read. */
export const FIRST_ROLE = 'employee';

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

/** Writes the resource, the roles that refer to its actions, then the tenant. */
export async function applyPolicy(permit: Permit, log: Log): Promise<void> {
  const resource = BLOG_RESOURCE;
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
    // Permit write: api.roles creates each role with its permissions on Blog. Updating sets the
    // permissions to exactly this list.
    await upsert(
      `role ${role.key}`,
      log,
      () => permit.api.roles.create(role),
      () =>
        permit.api.roles.update(role.key, {
          name: role.name,
          ...(role.description === undefined ? {} : { description: role.description }),
          ...(role.permissions === undefined ? {} : { permissions: role.permissions }),
        }),
    );
  }
  const tenant = BLOG_TENANT;
  // Permit write: api.tenants creates the tenant the user's role is assigned in.
  await upsert(
    `tenant ${tenant.key}`,
    log,
    () => permit.api.tenants.create(tenant),
    () =>
      permit.api.tenants.update(tenant.key, {
        name: tenant.name,
        ...(tenant.description === undefined ? {} : { description: tenant.description }),
      }),
  );
}

/**
 * Creates or updates the user from `src/utils/user.json`, and gives it the Employee role in the
 * tenant when it has no role there yet. A role you assign in Permit later is kept.
 */
export async function applyUser(permit: Permit, user: User, log: Log): Promise<void> {
  try {
    // Permit write: api.users.sync creates the user, or updates it when it exists.
    await permit.api.users.sync({ key: user.key, email: user.email });
    log(`  synced user ${user.key}`);
    // Permit read: the user's roles in the tenant.
    const assigned = await permit.api.users.getAssignedRoles({ user: user.key, tenant: TENANT });
    if (assigned.length > 0) {
      const roles = assigned.map((assignment) => assignment.role).join(', ');
      log(`  kept the roles of ${user.key} in ${TENANT}: ${roles}`);
      return;
    }
    // Permit write: assigns the first role in the tenant.
    await permit.api.users.assignRole({ user: user.key, role: FIRST_ROLE, tenant: TENANT });
    log(`  assigned ${FIRST_ROLE} to ${user.key} in ${TENANT}`);
  } catch (error) {
    throw new Error(`user ${user.key}: ${describePermitError(error)}`, { cause: error });
  }
}
