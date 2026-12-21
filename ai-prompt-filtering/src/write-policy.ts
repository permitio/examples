import {
  type ConditionSetCreate,
  type ConditionSetRuleCreate,
  type Permit,
  PermitApiError,
  type RoleAssignmentRead,
} from 'permitio';
import {
  ACTION,
  DEMO_USERS,
  GRANTS,
  isResourceSet,
  RESOURCE_SETS,
  RESOURCES,
  type RoleKey,
  ROLES,
  TENANT,
} from '#src/policy';

type Api = Permit['api'];

/** The parts of the Permit SDK's API client the setup uses. Tests replace it. */
export interface PolicyApi {
  resources: Pick<Api['resources'], 'create' | 'update'>;
  roles: Pick<Api['roles'], 'create' | 'update'>;
  conditionSets: Pick<Api['conditionSets'], 'create' | 'update'>;
  conditionSetRules: Pick<Api['conditionSetRules'], 'create'>;
  users: Pick<Api['users'], 'sync'>;
  roleAssignments: {
    list(params: { user: string; tenant: string }): Promise<RoleAssignmentRead[]>;
    assign: Api['roleAssignments']['assign'];
    unassign: Api['roleAssignments']['unassign'];
  };
}

export type Log = (line: string) => void;

/** The error's message, with the status and body of a Permit API error. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const response = err instanceof PermitApiError ? err.response : undefined;
  if (response === undefined) return err.message || err.name;
  const body = response.data === undefined ? '' : ` ${JSON.stringify(response.data).slice(0, 500)}`;
  return `${err.message || err.name} (HTTP ${String(response.status)})${body}`;
}

function isConflict(err: unknown): boolean {
  return err instanceof PermitApiError && err.response?.status === 409;
}

/** Runs one API call, labelling any error with what was being written. */
async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw new Error(`${label}: ${describeError(err)}`, { cause: err });
  }
}

/**
 * Creates an object; when Permit answers 409 because it exists, updates it to this definition
 * instead, or leaves it when there is nothing to update.
 */
async function upsert(
  log: Log,
  label: string,
  create: () => Promise<unknown>,
  update?: () => Promise<unknown>,
): Promise<void> {
  try {
    await create();
    log(`created  ${label}`);
    return;
  } catch (err) {
    if (!isConflict(err)) throw new Error(`${label}: ${describeError(err)}`, { cause: err });
  }
  if (update === undefined) {
    log(`exists   ${label}`);
    return;
  }
  await step(label, update);
  log(`updated  ${label}`);
}

/** A resource set: the `HotelType` rates whose `rateType` equals the set's. */
export function resourceSetPayload(set: (typeof RESOURCE_SETS)[number]) {
  return {
    key: set.key,
    name: set.name,
    type: 'resourceset',
    resource_id: 'HotelType',
    conditions: { allOf: [{ allOf: [{ 'resource.rateType': { equals: set.rateType } }] }] },
  } satisfies ConditionSetCreate;
}

/** The permissions a role holds on whole resource types, such as `FinancialData:read`. */
export function rolePermissions(role: RoleKey): string[] {
  return GRANTS[role].filter((target) => !isResourceSet(target)).map((t) => `${t}:${ACTION}`);
}

/**
 * The role grants on resource sets. `is_role` grants a role, as the Policy Editor does when you
 * check a role's box under a resource set.
 */
export function resourceSetRules(): ConditionSetRuleCreate[] {
  return ROLES.flatMap(({ key: role }) =>
    GRANTS[role].filter(isResourceSet).map((set) => ({
      user_set: role,
      is_role: true,
      permission: `HotelType:${ACTION}`,
      resource_set: set,
    })),
  );
}

/**
 * Creates the policy and the test users in a Permit environment, or brings them back to this
 * definition when they are there already, so it is safe to run again. Each test user ends with
 * exactly its one role in the default tenant: a role given by hand in the dashboard is removed.
 */
export async function writePolicy(api: PolicyApi, log: Log): Promise<void> {
  for (const resource of RESOURCES) {
    const { key, ...update } = resource;
    // Permit write: the resource with its read action and attributes (api.resources).
    await upsert(
      log,
      `resource ${key}`,
      () => api.resources.create(resource),
      () => api.resources.update(key, update),
    );
  }

  for (const role of ROLES) {
    const permissions = rolePermissions(role.key);
    const { name, description } = role;
    // Permit write: the role and its permissions on whole resource types (api.roles).
    await upsert(
      log,
      `role ${role.key}`,
      () => api.roles.create({ ...role, permissions }),
      () => api.roles.update(role.key, { name, description, permissions }),
    );
  }

  for (const set of RESOURCE_SETS) {
    const payload = resourceSetPayload(set);
    const { name, conditions } = payload;
    // Permit write: the ABAC resource set on HotelType (api.conditionSets).
    await upsert(
      log,
      `resource set ${set.key}`,
      () => api.conditionSets.create(payload),
      () => api.conditionSets.update(set.key, { name, conditions }),
    );
  }

  for (const rule of resourceSetRules()) {
    // Permit write: a role's read on a resource set (api.conditionSetRules.create).
    await upsert(log, `grant ${rule.user_set} ${rule.permission} on ${rule.resource_set}`, () =>
      api.conditionSetRules.create(rule),
    );
  }

  for (const user of DEMO_USERS) {
    // Permit write: the test user, created or replaced (api.users.sync).
    const { created } = await step(`sync user ${user.key}`, () =>
      api.users.sync({ key: user.key }),
    );
    log(`${created ? 'created ' : 'synced  '} user ${user.key}`);
    await setRole(api, log, user);
  }
}

/** Leaves the user with exactly `role` in the default tenant. */
async function setRole(api: PolicyApi, log: Log, user: { key: string; role: RoleKey }) {
  const label = `role ${user.role} for ${user.key}`;
  // Permit read: the user's roles in the default tenant (api.roleAssignments.list).
  const assigned = await step(`list roles of ${user.key}`, () =>
    api.roleAssignments.list({ user: user.key, tenant: TENANT }),
  );
  for (const { role } of assigned.filter((a) => a.role !== user.role)) {
    // Permit write: removes a role the user should not have (api.roleAssignments.unassign).
    await step(`unassign role ${role} from ${user.key}`, () =>
      api.roleAssignments.unassign({ user: user.key, role, tenant: TENANT }),
    );
    log(`removed  role ${role} from ${user.key}`);
  }
  if (assigned.some((a) => a.role === user.role)) {
    log(`exists   ${label}`);
    return;
  }
  // Permit write: the user's role in the default tenant (api.roleAssignments.assign).
  await upsert(log, label, () =>
    api.roleAssignments.assign({ user: user.key, role: user.role, tenant: TENANT }),
  );
}
