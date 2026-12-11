import type {
  ConditionSetCreate,
  ConditionSetRuleCreate,
  ConditionSetRuleRead,
  Permit,
} from 'permitio';
import { describeError } from '#src/errors';
import {
  type ConditionSetSpec,
  DOCUMENT,
  RESOURCE_KEY,
  RESOURCE_SETS,
  ROLES,
  RULES,
  TENANT,
  USER_ATTRIBUTES,
  USER_SETS,
  USERS,
} from '#src/model';

type Api = Permit['api'];

/** The parts of the Permit SDK's API client the setup uses. Tests replace it. */
export interface PolicyApi {
  resources: Pick<Api['resources'], 'list' | 'create' | 'update'>;
  resourceAttributes: Pick<Api['resourceAttributes'], 'list' | 'create' | 'update'>;
  roles: Pick<Api['roles'], 'list' | 'create' | 'update'>;
  conditionSets: Pick<Api['conditionSets'], 'list' | 'create' | 'update'>;
  conditionSetRules: Pick<Api['conditionSetRules'], 'list' | 'create' | 'delete'>;
  users: Pick<Api['users'], 'sync' | 'getAssignedRoles' | 'assignRole' | 'unassignRole'>;
}

type RuleFilter = Parameters<Api['conditionSetRules']['list']>[0];

export type Log = (line: string) => void;

/** Permit's built-in resource that holds the user attributes. */
const USER_RESOURCE = '__user';

/** A user set or resource set as the API takes it. Resource sets belong to the document. */
export function conditionSetPayload(set: ConditionSetSpec): ConditionSetCreate {
  const { key, name, description, type, conditions } = set;
  const payload: ConditionSetCreate = { key, name, description, type, conditions };
  if (type === 'resourceset') payload.resource_id = RESOURCE_KEY;
  return payload;
}

/** One grant per rule in RULES, as the API takes it. */
export function rulePayloads(): ConditionSetRuleCreate[] {
  return RULES.map(({ userSet, action, resourceSet }) => ({
    user_set: userSet,
    permission: `${RESOURCE_KEY}:${action}`,
    resource_set: resourceSet,
  }));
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
 * Creates the policy and the demo users in a Permit environment, or brings them back to this
 * definition when they exist already, so it is safe to run again. It reads each list first rather
 * than relying on a 409 from a create, because the SDK logs every failed call as an error. A rule
 * between this policy's sets that RULES no longer lists is removed; rules on any other set are left
 * alone. The environment is meant to be the example's own, so the first page of each list (100
 * entries) holds everything.
 */
export async function writePolicy(api: PolicyApi, log: Log): Promise<void> {
  // Permit read: the resources (api.resources.list).
  const resources = await step('list resources', () => api.resources.list());
  const { key: resourceKey, ...resourceUpdate } = DOCUMENT;
  if (resources.some((r) => r.key === resourceKey)) {
    // Permit write: the resource's actions and attributes (api.resources.update).
    await step(`update resource ${resourceKey}`, () =>
      api.resources.update(resourceKey, resourceUpdate),
    );
    log(`updated resource ${resourceKey}`);
  } else {
    // Permit write: a new resource (api.resources.create).
    await step(`create resource ${resourceKey}`, () => api.resources.create(DOCUMENT));
    log(`created resource ${resourceKey}`);
  }

  // Permit read: the user attributes (api.resourceAttributes.list on __user).
  const attributes = await step('list user attributes', () =>
    api.resourceAttributes.list({ resourceKey: USER_RESOURCE }),
  );
  for (const attribute of USER_ATTRIBUTES) {
    const { key, ...update } = attribute;
    if (attributes.some((a) => a.key === key)) {
      // Permit write: the user attribute (api.resourceAttributes.update).
      await step(`update user attribute ${key}`, () =>
        api.resourceAttributes.update(USER_RESOURCE, key, update),
      );
      log(`updated user attribute ${key}`);
    } else {
      // Permit write: a new user attribute (api.resourceAttributes.create).
      await step(`create user attribute ${key}`, () =>
        api.resourceAttributes.create(USER_RESOURCE, attribute),
      );
      log(`created user attribute ${key}`);
    }
  }

  // Permit read: the roles (api.roles.list).
  const roles = await step('list roles', () => api.roles.list());
  for (const role of ROLES) {
    const { key, name, description, permissions } = role;
    if (roles.some((r) => r.key === key)) {
      // Permit write: the role's permissions (api.roles.update).
      await step(`update role ${key}`, () =>
        api.roles.update(key, { name, description, permissions: [...permissions] }),
      );
      log(`updated role ${key}`);
    } else {
      // Permit write: a new role (api.roles.create).
      await step(`create role ${key}`, () =>
        api.roles.create({ key, name, description, permissions: [...permissions] }),
      );
      log(`created role ${key}`);
    }
  }

  // Permit read: the user sets and resource sets (api.conditionSets.list).
  const sets = await step('list condition sets', () => api.conditionSets.list());
  for (const spec of [...USER_SETS, ...RESOURCE_SETS]) {
    const kind = spec.type === 'userset' ? 'user set' : 'resource set';
    if (sets.some((s) => s.key === spec.key)) {
      const { name, description, conditions } = spec;
      // Permit write: the set's conditions (api.conditionSets.update).
      await step(`update ${kind} ${spec.key}`, () =>
        api.conditionSets.update(spec.key, { name, description, conditions }),
      );
      log(`updated ${kind} ${spec.key}`);
    } else {
      // Permit write: a new set (api.conditionSets.create).
      await step(`create ${kind} ${spec.key}`, () =>
        api.conditionSets.create(conditionSetPayload(spec)),
      );
      log(`created ${kind} ${spec.key}`);
    }
  }

  const granted: ConditionSetRuleRead[] = [];
  for (const { key: userSet } of USER_SETS) {
    // The SDK's type asks for all three filters, but the API takes each on its own and the SDK
    // leaves out the ones that are undefined.
    const filter = { userSetKey: userSet } as RuleFilter;
    // Permit read: the user set's rules (api.conditionSetRules.list).
    granted.push(
      ...(await step(`list rules of ${userSet}`, () => api.conditionSetRules.list(filter))),
    );
  }
  const grantedLabels = new Set(granted.map(ruleLabel));
  const wanted = rulePayloads();
  for (const rule of wanted) {
    const label = ruleLabel(rule);
    if (grantedLabels.has(label)) {
      log(`already granted ${label}`);
      continue;
    }
    // Permit write: a rule (api.conditionSetRules.create).
    await step(`grant ${label}`, () => api.conditionSetRules.create(rule));
    log(`granted ${label}`);
  }
  const wantedLabels = new Set(wanted.map(ruleLabel));
  const ownSets = new Set<string>([...USER_SETS, ...RESOURCE_SETS].map((set) => set.key));
  for (const rule of granted) {
    const label = ruleLabel(rule);
    if (wantedLabels.has(label) || !ownSets.has(rule.user_set) || !ownSets.has(rule.resource_set))
      continue;
    const { user_set, permission, resource_set } = rule;
    // Permit write: removes a rule RULES no longer lists (api.conditionSetRules.delete).
    await step(`revoke ${label}`, () =>
      api.conditionSetRules.delete({ user_set, permission, resource_set }),
    );
    log(`revoked ${label}`);
  }

  for (const user of USERS) {
    const { key, email, role } = user;
    // Permit write: the demo user and its attributes (api.users.sync), created or replaced.
    const { created } = await step(`sync user ${key}`, () =>
      api.users.sync({ key, email, attributes: { ...user.attributes } }),
    );
    log(`${created ? 'created' : 'updated'} user ${key}`);
    // Permit read: the user's roles in the tenant (api.users.getAssignedRoles).
    const assigned = await step(`list roles of ${key}`, () =>
      api.users.getAssignedRoles({ user: key, tenant: TENANT }),
    );
    for (const assignment of assigned) {
      if (assignment.role === role) continue;
      // Permit write: removes a role the user should not have (api.users.unassignRole).
      await step(`unassign ${assignment.role} from ${key}`, () =>
        api.users.unassignRole({ user: key, role: assignment.role, tenant: TENANT }),
      );
      log(`unassigned ${assignment.role} from ${key}`);
    }
    if (assigned.some((a) => a.role === role)) {
      log(`${key} has role ${role}`);
      continue;
    }
    // Permit write: the user's role in the tenant (api.users.assignRole).
    await step(`assign ${role} to ${key}`, () =>
      api.users.assignRole({ user: key, role, tenant: TENANT }),
    );
    log(`assigned ${role} to ${key}`);
  }
}
