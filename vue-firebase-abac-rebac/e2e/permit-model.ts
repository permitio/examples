// A test-only, in-memory model of Permit for this example: the policy of setup/policy.ts, the demo
// users of shared/demo.ts, and the order instances and `Order#Vendor` roles the backend writes. It
// decides a check as the PDP would for this policy. The browser tests serve it over HTTP
// (e2e/fake-permit.ts), and the unit tests' fake Permit client calls it directly.
import { PERSONAS, TENANT } from '#shared/demo';
import { CONDITION_SET_RULES, CONDITION_SETS, ORDER_ROLES, ROLES } from '#setup/policy';

export interface CheckInput {
  user: { key: string; attributes?: Record<string, unknown> };
  action: string;
  resource: {
    type: string;
    key?: string;
    tenant?: string;
    attributes?: Record<string, unknown>;
  };
}

export interface RoleAssignment {
  user: string;
  role: string;
  tenant?: string;
  resource_instance?: string;
}

type Subject = Record<'user' | 'resource', Record<string, unknown>>;

const OPERATORS: Record<string, (value: number, operand: number) => boolean> = {
  'greater-than-equals': (value, operand) => value >= operand,
  'less-than': (value, operand) => value < operand,
};

/**
 * Whether `subject` meets a condition set's conditions. Only the shape and operators this policy
 * uses are known; anything else throws, so a policy change this model cannot follow breaks the
 * tests instead of passing them.
 */
function meets(conditions: unknown, subject: Subject): boolean {
  const groups = (conditions as { allOf: Array<{ allOf: Array<Record<string, object>> }> }).allOf;
  return groups.every((group) =>
    group.allOf.every((clause) =>
      Object.entries(clause).every(([path, comparison]) => {
        const [scope, attribute = ''] = path.split('.') as ['user' | 'resource', string];
        const value = subject[scope][attribute];
        const [entry, ...rest] = Object.entries(comparison as Record<string, number>);
        const compare = entry === undefined ? undefined : OPERATORS[entry[0]];
        if (entry === undefined || rest.length > 0 || compare === undefined) {
          throw new Error(`permit-model: unsupported condition ${JSON.stringify(clause)}`);
        }
        return typeof value === 'number' && compare(value, entry[1]);
      }),
    ),
  );
}

function conditionSet(key: string) {
  const set = CONDITION_SETS.find((candidate) => candidate.key === key);
  if (set === undefined) throw new Error(`permit-model: unknown condition set ${key}`);
  return set;
}

export class PermitModel {
  /** Tenant roles by user key. */
  readonly roles = new Map<string, Set<string>>();
  /** Instances as `Resource:key`. */
  readonly instances = new Set<string>();
  /** Instance roles as `user|role|Resource:key`. */
  readonly instanceRoles = new Set<string>();

  constructor() {
    for (const { uid, role } of PERSONAS) this.roles.set(uid, new Set([role]));
  }

  /** Decides a check as the PDP would for this example's policy. */
  allowed({ user, action, resource }: CheckInput): boolean {
    if ((resource.tenant ?? TENANT) !== TENANT) return false;
    const permission = `${resource.type}:${action}`;
    const userRoles = ROLES.filter((role) => this.roles.get(user.key)?.has(role.key));

    // RBAC: a tenant role grants the permission on every resource of the type.
    const grants = (permissions: readonly string[]) => permissions.includes(permission);
    if (userRoles.some((role) => grants(role.permissions))) return true;

    // ReBAC: an instance role on this very resource, which the backend assigned through the API.
    if (resource.key !== undefined && resource.type === 'Order') {
      const instance = `Order:${resource.key}`;
      const viaInstance = ORDER_ROLES.some(
        (role) =>
          this.instanceRoles.has(`${user.key}|${role.key}|${instance}`) &&
          (role.permissions ?? []).includes(action),
      );
      if (viaInstance) return true;
    }

    // ABAC: a user set (or a tenant role) granted the permission on a resource set.
    const subject = { user: user.attributes ?? {}, resource: resource.attributes ?? {} };
    return CONDITION_SET_RULES.some((rule) => {
      if (rule.permission !== permission) return false;
      if (!meets(conditionSet(rule.resource_set).conditions, subject)) return false;
      if (rule.is_role === true) return userRoles.some((role) => role.key === rule.user_set);
      return meets(conditionSet(rule.user_set).conditions, subject);
    });
  }

  /** Registers an instance: 201, or 409 when it exists. */
  createInstance(resource: string, key: string): 201 | 409 {
    const instance = `${resource}:${key}`;
    if (this.instances.has(instance)) return 409;
    this.instances.add(instance);
    return 201;
  }

  /** Deletes an instance (`Resource:key`) and its instance roles: 204, or 404. */
  deleteInstance(instance: string): 204 | 404 {
    for (const entry of this.instanceRoles) {
      if (entry.endsWith(`|${instance}`)) this.instanceRoles.delete(entry);
    }
    return this.instances.delete(instance) ? 204 : 404;
  }

  /** Assigns a tenant or instance role: 201, 409 when held, 404 for an unknown instance. */
  assign({ user, role, resource_instance: instance }: RoleAssignment): 201 | 404 | 409 {
    if (instance === undefined) {
      const roles = this.roles.get(user) ?? new Set<string>();
      if (roles.has(role)) return 409;
      this.roles.set(user, roles.add(role));
      return 201;
    }
    if (!this.instances.has(instance)) return 404;
    const entry = `${user}|${role}|${instance}`;
    if (this.instanceRoles.has(entry)) return 409;
    this.instanceRoles.add(entry);
    return 201;
  }
}
