// Answers checks from the policy in setup/policy.ts the way Permit's PDP does, for the tests only:
// the mock Permit (browser tests) and the fake client (unit tests) both use it. e2e/check-pdp.ts
// asks a real PDP the same questions (DECISION_CASES), to show the two agree.
import { DEMO_USERS, TENANT } from '#shared/demo';
import { CONDITION_SET_RULES, CONDITION_SETS, RESOURCES, ROLES } from '#setup/policy';

/** A permission check, in the shape the permitio SDK sends to the PDP. */
export interface CheckQuery {
  user: { key: string; attributes?: Record<string, unknown> };
  action: string;
  resource: {
    type: string;
    key?: string;
    tenant?: string;
    attributes?: Record<string, unknown>;
  };
}

/** The users' roles: what setup and the backend write to Permit. */
export interface PolicyState {
  /** User key to their roles in the tenant. */
  roles: Map<string, Set<string>>;
  /** `Order:<key>` to the `<user>#<role>` instance roles on it. */
  instanceRoles: Map<string, Set<string>>;
}

/** The roles setup assigns to the demo users. */
export function demoState(): PolicyState {
  return {
    roles: new Map(DEMO_USERS.map(({ uid, role }) => [uid, new Set<string>([role])])),
    instanceRoles: new Map(),
  };
}

export function assignRole(
  state: PolicyState,
  user: string,
  role: string,
  resourceInstance?: string,
): void {
  if (resourceInstance === undefined) {
    const roles = state.roles.get(user) ?? new Set<string>();
    roles.add(role);
    state.roles.set(user, roles);
    return;
  }
  const holders = state.instanceRoles.get(resourceInstance) ?? new Set<string>();
  holders.add(`${user}#${role}`);
  state.instanceRoles.set(resourceInstance, holders);
}

type Facts = Record<string, Record<string, unknown> | undefined>;

/** Evaluates a condition set's conditions (allOf / anyOf of `{ 'path': { operator: value } }`). */
function matches(conditions: unknown, facts: Facts): boolean {
  const node = conditions as Record<string, unknown>;
  if (Array.isArray(node['allOf'])) return node['allOf'].every((child) => matches(child, facts));
  if (Array.isArray(node['anyOf'])) return node['anyOf'].some((child) => matches(child, facts));
  return Object.entries(node).every(([path, test]) => {
    const [scope = '', attribute = ''] = path.split('.');
    const actual = facts[scope]?.[attribute];
    return Object.entries(test as Record<string, unknown>).every(([operator, expected]) => {
      if (typeof actual !== 'number' || typeof expected !== 'number') return false;
      if (operator === 'greater-than-equals') return actual >= expected;
      if (operator === 'less-than') return actual < expected;
      throw new Error(`The policy engine does not know the operator ${operator}.`);
    });
  });
}

const conditionsOf = (key: string) => CONDITION_SETS.find((set) => set.key === key)?.conditions;

export function isAllowed(state: PolicyState, { user, action, resource }: CheckQuery): boolean {
  // A user's roles count only in the tenant they were assigned in.
  if ((resource.tenant ?? TENANT) !== TENANT) return false;
  const permission = `${resource.type}:${action}`;
  const roles = state.roles.get(user.key) ?? new Set<string>();

  // RBAC: a role's permissions cover every instance of the resource.
  for (const role of ROLES) {
    if (roles.has(role.key) && role.permissions.includes(permission as never)) return true;
  }

  // ReBAC: an instance role on this very instance.
  if (resource.key !== undefined) {
    const holders = state.instanceRoles.get(`${resource.type}:${resource.key}`);
    const instanceRoles = RESOURCES.find(({ key }) => key === resource.type)?.roles ?? {};
    for (const [role, { permissions }] of Object.entries(
      instanceRoles as Record<string, { permissions: string[] }>,
    )) {
      if (permissions.includes(action) && holders?.has(`${user.key}#${role}`)) return true;
    }
  }

  // ABAC: a rule whose resource set matches the resource and whose user set (or role) the user is
  // in.
  const facts: Facts = { user: user.attributes, resource: resource.attributes };
  return CONDITION_SET_RULES.some((rule) => {
    if (rule.permission !== permission) return false;
    if (!matches(conditionsOf(rule.resource_set), facts)) return false;
    const userSet = conditionsOf(rule.user_set);
    return userSet === undefined ? roles.has(rule.user_set) : matches(userSet, facts);
  });
}

/** Questions with known answers, asked of the policy engine (unit tests) and of a real PDP. */
export const DECISION_CASES: ReadonlyArray<{ query: CheckQuery; allow: boolean; why: string }> = [
  ...[
    ['customer1', 'Meal', 'read', true],
    ['customer1', 'Meal', 'create', false],
    ['customer1', 'Order', 'create', true],
    ['customer1', 'Order', 'fulfill', false],
    ['customer1', 'Order', 'assign-rider', false],
    ['vendor1', 'Meal', 'create', true],
    ['vendor1', 'Meal', 'delete', true],
    ['vendor1', 'Order', 'create', false],
    ['vendor1', 'Order', 'fulfill', false],
    ['rider1', 'Order', 'read', true],
    ['rider1', 'Meal', 'read', false],
    ['admin1', 'Order', 'assign-rider', true],
    ['admin1', 'Order', 'fulfill', true],
  ].map(([user, type, action, allow]) => ({
    query: {
      user: { key: String(user) },
      action: String(action),
      resource: { type: String(type) },
    },
    allow: Boolean(allow),
    why: 'RBAC',
  })),
  ...[
    ['customer1', 500, true],
    ['customer1', 499, false],
    ['admin1', 900, true],
    ['vendor1', 900, false],
  ].map(([user, cost, allow]) => ({
    query: {
      user: { key: String(user) },
      action: 'create-with-free-delivery',
      resource: { type: 'Order', attributes: { cost } },
    },
    allow: Boolean(allow),
    why: 'ABAC free delivery',
  })),
  ...[
    ['rider2', 40, 120, true],
    ['rider2', 40, 500, false],
    ['rider1', 620, 500, true],
    ['rider1', 620, 120, true],
    ['customer1', 900, 120, false],
    ['admin1', 0, 900, true],
  ].map(([user, rides, cost, allow]) => ({
    query: {
      user: { key: String(user), attributes: { number_of_rides: rides } },
      action: 'deliver',
      resource: { type: 'Order', attributes: { cost } },
    },
    allow: Boolean(allow),
    why: 'ABAC rider eligibility',
  })),
];
