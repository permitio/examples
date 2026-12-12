import type {
  ConditionSetCreate,
  ConditionSetRuleCreate,
  ConditionSetRuleRead,
  Permit,
  ResourceCreate,
} from 'permitio';
import {
  ACTION_NAMES,
  ACTIONS,
  APPROVED,
  DEMO_USERS,
  PUBLISHED,
  RESOURCE_NAMES,
  RESOURCE_SETS,
  RESOURCES,
  ROLE_KEYS,
  ROLES,
  type ResourceSet,
  SET_GRANTS,
  type SetGrant,
  TENANT,
  USER_SETS,
  type UserSet,
} from '#src/policy';

type Api = Permit['api'];

/** The parts of the Permit SDK's API client the setup uses. Tests replace it. */
export interface PolicyApi {
  resources: Pick<Api['resources'], 'list' | 'create' | 'update'>;
  resourceAttributes: Pick<Api['resourceAttributes'], 'list' | 'create' | 'update'>;
  roles: Pick<Api['roles'], 'list' | 'create' | 'update'>;
  conditionSets: Pick<Api['conditionSets'], 'list' | 'create' | 'update'>;
  conditionSetRules: Pick<Api['conditionSetRules'], 'list' | 'create' | 'delete'>;
  tenants: Pick<Api['tenants'], 'list' | 'create'>;
  users: Pick<Api['users'], 'sync'>;
  roleAssignments: Pick<Api['roleAssignments'], 'list' | 'unassign'>;
}

export type Log = (line: string) => void;

type RuleFilter = Parameters<Api['conditionSetRules']['list']>[0];

/** Permit's built-in resource that holds the user attributes. */
const USER_RESOURCE = '__user';
/** The prefix of the user set Permit keeps for each role, and the resource set for each resource. */
const AUTOGEN = '__autogen_';

/** The resources, each with one action per HTTP method; posts also get `published`. */
export function resourcePayloads(): ResourceCreate[] {
  return RESOURCES.map((key) => ({
    key,
    name: RESOURCE_NAMES[key],
    actions: Object.fromEntries(ACTIONS.map((action) => [action, { name: ACTION_NAMES[action] }])),
    ...(key === 'post'
      ? {
          attributes: {
            [PUBLISHED]: { type: 'bool', description: 'Whether the post is published' },
          },
        }
      : {}),
  }));
}

/** A set as setup writes it: every field it sends is filled in. */
export type SetPayload = ConditionSetCreate &
  Required<Pick<ConditionSetCreate, 'type' | 'conditions'>>;

export function userSetPayload(set: UserSet): SetPayload {
  return {
    key: set.key,
    name: set.name,
    type: 'userset',
    conditions: { allOf: [{ allOf: [{ [`user.${set.attribute}`]: { equals: set.equals } }] }] },
  };
}

export function resourceSetPayload(set: ResourceSet): SetPayload {
  return {
    key: set.key,
    name: set.name,
    type: 'resourceset',
    resource_id: set.resource,
    conditions: {
      allOf: [{ allOf: [{ [`resource.${set.attribute}`]: { equals: set.equals } }] }],
    },
  };
}

/**
 * One rule per SET_GRANTS entry. A role or a whole resource is named through the set Permit keeps
 * for it (`is_role`, `is_resource`), as the policy editor does for a role row or resource column.
 */
export function grantRule(grant: SetGrant): ConditionSetRuleCreate {
  if ('userSet' in grant)
    return {
      user_set: grant.userSet,
      permission: `${grant.resource}:${grant.action}`,
      resource_set: `${AUTOGEN}${grant.resource}`,
    };
  const set = RESOURCE_SETS.find((s) => s.key === grant.resourceSet);
  if (set === undefined) throw new Error(`SET_GRANTS names no resource set ${grant.resourceSet}`);
  return {
    user_set: `${AUTOGEN}${grant.role}`,
    permission: `${set.resource}:${grant.action}`,
    resource_set: set.key,
  };
}

/** The error's message, with the status and body of a Permit API error. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const response = (err as { response?: { status?: unknown; data?: unknown } }).response;
  if (response === undefined) return err.message || err.name;
  const body = response.data === undefined ? '' : ` ${JSON.stringify(response.data).slice(0, 500)}`;
  return `${err.message || err.name} (HTTP ${String(response.status)})${body}`;
}

/** Runs one API call, labelling any error with what was being written. */
async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw new Error(`${label}: ${describeError(err)}`, { cause: err });
  }
}

function ruleLabel(rule: { user_set: string; permission: string; resource_set: string }): string {
  return `${rule.user_set} may ${rule.permission} on ${rule.resource_set}`;
}

/**
 * Writes the blog post's policy and its four users to a Permit environment, or brings what is there
 * back to this definition, so it is safe to run again. It reads each list first rather than relying
 * on a 409 from a create, because the SDK logs every failed call as an error. Updating a role sets
 * its permissions to exactly these; a set grant between this policy's sets that SET_GRANTS does not
 * list is removed, and so is a demo user's role in the tenant that DEMO_USERS does not give it. The
 * environment is meant to be the example's own, so the first page of each list holds everything.
 */
export async function writePolicy(api: PolicyApi, log: Log): Promise<void> {
  // Permit read: the resources (api.resources.list).
  const resources = await step('list resources', () => api.resources.list());
  for (const resource of resourcePayloads()) {
    const { key, ...update } = resource;
    if (resources.some((r) => r.key === key)) {
      // Permit write: the resource's actions and attributes (api.resources.update).
      await step(`update resource ${key}`, () => api.resources.update(key, update));
      log(`updated resource ${key}`);
    } else {
      // Permit write: a new resource (api.resources.create).
      await step(`create resource ${key}`, () => api.resources.create(resource));
      log(`created resource ${key}`);
    }
  }

  // Permit read: the user attributes (api.resourceAttributes.list on __user).
  const attributes = await step('list user attributes', () =>
    api.resourceAttributes.list({ resourceKey: USER_RESOURCE }),
  );
  const approved = { type: 'bool', description: 'Whether the writer may publish' } as const;
  if (attributes.some((a) => a.key === APPROVED)) {
    // Permit write: the user attribute (api.resourceAttributes.update).
    await step(`update user attribute ${APPROVED}`, () =>
      api.resourceAttributes.update(USER_RESOURCE, APPROVED, approved),
    );
    log(`updated user attribute ${APPROVED}`);
  } else {
    // Permit write: a new user attribute (api.resourceAttributes.create).
    await step(`create user attribute ${APPROVED}`, () =>
      api.resourceAttributes.create(USER_RESOURCE, { key: APPROVED, ...approved }),
    );
    log(`created user attribute ${APPROVED}`);
  }

  // Permit read: the roles (api.roles.list).
  const roles = await step('list roles', () => api.roles.list());
  for (const role of ROLES) {
    const { key, name, description } = role;
    const permissions = Object.entries(role.grants).flatMap(([resource, actions]) =>
      actions.map((action) => `${resource}:${action}`),
    );
    const label = `${key}: ${permissions.join(', ')}`;
    if (roles.some((r) => r.key === key)) {
      // Permit write: the role's permissions (api.roles.update).
      await step(`update role ${key}`, () =>
        api.roles.update(key, { name, description, permissions }),
      );
      log(`updated role ${label}`);
    } else {
      // Permit write: a new role (api.roles.create).
      await step(`create role ${key}`, () =>
        api.roles.create({ key, name, description, permissions }),
      );
      log(`created role ${label}`);
    }
  }

  // Permit read: the user sets and resource sets (api.conditionSets.list).
  const existingSets = await step('list condition sets', () => api.conditionSets.list());
  const sets = [...USER_SETS.map(userSetPayload), ...RESOURCE_SETS.map(resourceSetPayload)];
  for (const set of sets) {
    const kind = set.type === 'userset' ? 'user set' : 'resource set';
    if (existingSets.some((s) => s.key === set.key)) {
      const { name, conditions } = set;
      // Permit write: the set's conditions (api.conditionSets.update).
      await step(`update ${kind} ${set.key}`, () =>
        api.conditionSets.update(set.key, { name, conditions }),
      );
      log(`updated ${kind} ${set.key}`);
    } else {
      // Permit write: a new set (api.conditionSets.create).
      await step(`create ${kind} ${set.key}`, () => api.conditionSets.create(set));
      log(`created ${kind} ${set.key}`);
    }
  }

  const wanted = SET_GRANTS.map(grantRule);
  const userSets = [...new Set(wanted.map((rule) => rule.user_set))];
  const granted: ConditionSetRuleRead[] = [];
  for (const userSet of userSets) {
    // The SDK's type asks for all three filters, but the API takes each on its own and the SDK
    // leaves out the ones that are undefined.
    const filter = { userSetKey: userSet } as RuleFilter;
    // Permit read: the user set's grants (api.conditionSetRules.list).
    const rules = await step(`list grants of ${userSet}`, () => api.conditionSetRules.list(filter));
    granted.push(...rules);
  }
  const grantedLabels = new Set(granted.map(ruleLabel));
  for (const rule of wanted) {
    const label = ruleLabel(rule);
    if (grantedLabels.has(label)) {
      log(`already granted ${label}`);
      continue;
    }
    // Permit write: a grant (api.conditionSetRules.create).
    await step(`grant ${label}`, () => api.conditionSetRules.create(rule));
    log(`granted ${label}`);
  }
  const wantedLabels = new Set(wanted.map(ruleLabel));
  const ownSets = new Set([
    ...userSets,
    ...wanted.map((rule) => rule.resource_set),
    ...sets.map((set) => set.key),
  ]);
  for (const rule of granted) {
    const label = ruleLabel(rule);
    if (wantedLabels.has(label) || !ownSets.has(rule.user_set) || !ownSets.has(rule.resource_set))
      continue;
    const { user_set, permission, resource_set } = rule;
    // Permit write: removes a grant SET_GRANTS no longer lists (api.conditionSetRules.delete).
    await step(`revoke ${label}`, () =>
      api.conditionSetRules.delete({ user_set, permission, resource_set }),
    );
    log(`revoked ${label}`);
  }

  // Permit read: the tenants (api.tenants.list). New environments come with `default`.
  const tenants = await step('list tenants', () => api.tenants.list());
  if (!tenants.some((t) => t.key === TENANT)) {
    // Permit write: the tenant (api.tenants.create).
    await step(`create tenant ${TENANT}`, () =>
      api.tenants.create({ key: TENANT, name: 'Default Tenant' }),
    );
    log(`created tenant ${TENANT}`);
  }

  for (const user of DEMO_USERS) {
    // Permit write: the user, its attributes and its role (api.users.sync), created or replaced.
    // A role given inline is added to the user's roles; it replaces none.
    const { created } = await step(`sync user ${user.key}`, () =>
      api.users.sync({
        key: user.key,
        email: user.key,
        first_name: user.name,
        attributes: user.attributes,
        role_assignments: [{ role: user.role, tenant: TENANT }],
      }),
    );
    // Permit read: the user's roles in the tenant (api.roleAssignments.list).
    const assigned = await step(`list roles of ${user.key}`, () =>
      api.roleAssignments.list({ user: user.key, tenant: TENANT }),
    );
    for (const { role } of assigned) {
      if (role === user.role || !(ROLE_KEYS as readonly string[]).includes(role)) continue;
      // Permit write: removes a role DEMO_USERS no longer gives (api.roleAssignments.unassign).
      await step(`unassign ${role} from ${user.key}`, () =>
        api.roleAssignments.unassign({ user: user.key, role, tenant: TENANT }),
      );
      log(`unassigned ${role} from ${user.key}`);
    }
    log(`${created ? 'created' : 'updated'} user ${user.key} (${user.role})`);
  }
}
