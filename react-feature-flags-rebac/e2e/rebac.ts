// A small ReBAC evaluator over setup/policy.ts, for the tests only: the mock PDP (browser tests)
// and the fake Permit client (unit tests) answer from it, so they decide the way the PDP does for
// this policy without a Permit account. It knows resource roles, `parent` tuples and the role
// derivations in RESOURCES; nothing else in Permit's model.
import { TENANT } from '#shared/demo';
import { RELATIONSHIP_TUPLES, RESOURCES, ROLE_ASSIGNMENTS } from '#setup/policy';

export interface RoleFact {
  user: string;
  role: string;
  /** `Type:key`, such as `Category:finance`. */
  resource_instance: string;
}

export interface TupleFact {
  subject: string;
  relation: string;
  object: string;
}

/** The relationships and roles a PDP would hold: the seed data, plus what the app writes. */
export interface Facts {
  roles: RoleFact[];
  tuples: TupleFact[];
}

/** The facts the setup script writes, as a fresh copy the caller may add to. */
export function seedFacts(): Facts {
  return {
    roles: ROLE_ASSIGNMENTS.map(({ user, role, resource_instance }) => ({
      user,
      role,
      resource_instance: resource_instance ?? '',
    })),
    tuples: RELATIONSHIP_TUPLES.map(({ subject, relation, object }) => ({
      subject,
      relation,
      object,
    })),
  };
}

interface RoleDefinition {
  permissions?: string[];
  granted_to?: {
    users_with_role?: Array<{ role: string; on_resource: string; linked_by_relation: string }>;
  };
}

function roleDefinitions(type: string): Record<string, RoleDefinition> {
  const resource = RESOURCES.find(({ key }) => key === type);
  return (resource?.roles ?? {}) as Record<string, RoleDefinition>;
}

/** The roles `user` has on `instance`: assigned on it, or derived from a role on a related one. */
export function rolesOn(facts: Facts, user: string, instance: string, depth = 0): Set<string> {
  const roles = new Set(
    facts.roles
      .filter((fact) => fact.user === user && fact.resource_instance === instance)
      .map(({ role }) => role),
  );
  if (depth > 5) return roles;
  const [type = ''] = instance.split(':');
  for (const [role, definition] of Object.entries(roleDefinitions(type))) {
    for (const rule of definition.granted_to?.users_with_role ?? []) {
      // A tuple `<on_resource>:<key> <relation> <instance>` links the two instances.
      const linked = facts.tuples.filter(
        (tuple) =>
          tuple.object === instance &&
          tuple.relation === rule.linked_by_relation &&
          tuple.subject.startsWith(`${rule.on_resource}:`),
      );
      if (linked.some(({ subject }) => rolesOn(facts, user, subject, depth + 1).has(rule.role))) {
        roles.add(role);
      }
    }
  }
  return roles;
}

/** Whether `user` may do `action` on `resource` (`Type:key`) in `tenant`. */
export function isAllowed(
  facts: Facts,
  user: string,
  action: string,
  resource: string,
  tenant: string = TENANT,
): boolean {
  if (tenant !== TENANT) return false;
  const [type = ''] = resource.split(':');
  const definitions = roleDefinitions(type);
  return [...rolesOn(facts, user, resource)].some((role) =>
    (definitions[role]?.permissions ?? []).includes(action),
  );
}
