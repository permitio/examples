/**
 * The example's Permit policy, as data, and `applyPolicy`, which writes it to the environment of
 * the API key. Existing objects are brought back to this definition, so it is safe to re-run.
 *
 * - `todo` resource with the actions `create`, `read`, `update` and `delete`.
 * - `Admin` role: every action. `Employee` role: `read` and `update` (edit and mark as done).
 * - `todo-tenant`: the tenant every user and role assignment lives in.
 */
import type { Permit, ResourceCreate, RoleCreate, TenantCreate } from 'permitio';
import { ACTIONS, ADMIN_ROLE, EMPLOYEE_ROLE, RESOURCE, TENANT } from '#functions/handlers';

export const TODO_RESOURCE: ResourceCreate = {
  key: RESOURCE,
  name: 'todo',
  description: 'A to-do in the TODOS table.',
  actions: Object.fromEntries(ACTIONS.map((action) => [action, {}])),
};

export const ADMIN: RoleCreate = {
  key: ADMIN_ROLE,
  name: 'Admin',
  description: 'May create, read, update and delete to-dos',
  permissions: ACTIONS.map((action) => `${RESOURCE}:${action}`),
};

export const EMPLOYEE: RoleCreate = {
  key: EMPLOYEE_ROLE,
  name: 'Employee',
  description: 'May read to-dos, edit them and mark them as done. Every new user gets it.',
  permissions: [`${RESOURCE}:read`, `${RESOURCE}:update`],
};

export const TODO_TENANT: TenantCreate = {
  key: TENANT,
  name: 'todo-tenant',
  description: 'The tenant of the TODO ORG app',
};

export type Log = (line: string) => void;

/** The HTTP status of a failed Permit API call, or undefined for other errors. */
export function permitStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined;
  const status = (error as { response?: { status?: unknown } }).response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Permit's explanation of a failed API call, falling back to the error's own message. */
export function describePermitError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const data = (error as { response?: { data?: unknown } }).response?.data;
    if (typeof data === 'object' && data !== null && 'message' in data) {
      return String(data.message);
    }
  }
  return error instanceof Error ? error.message : String(error);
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

/** Writes the resource, then the roles that refer to it, then the tenant. */
export async function applyPolicy(permit: Permit, log: Log): Promise<void> {
  const { key: resourceKey, ...resourceUpdate } = TODO_RESOURCE;
  // Permit write: the resource and its actions (api.resources).
  await upsert(
    `resource ${resourceKey}`,
    log,
    () => permit.api.resources.create(TODO_RESOURCE),
    () => permit.api.resources.update(resourceKey, resourceUpdate),
  );

  for (const role of [ADMIN, EMPLOYEE]) {
    const { key: roleKey, ...roleUpdate } = role;
    // Permit write: the role and its permissions, set to exactly this list (api.roles).
    await upsert(
      `role ${roleKey}`,
      log,
      () => permit.api.roles.create(role),
      () => permit.api.roles.update(roleKey, roleUpdate),
    );
  }

  const { key: tenantKey, ...tenantUpdate } = TODO_TENANT;
  // Permit write: the tenant (api.tenants).
  await upsert(
    `tenant ${tenantKey}`,
    log,
    () => permit.api.tenants.create(TODO_TENANT),
    () => permit.api.tenants.update(tenantKey, tenantUpdate),
  );
}
