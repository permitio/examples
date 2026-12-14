/**
 * Evaluates the example's policy (src/policy.ts) over its demo roles and relations, the way the PDP
 * does: a role on a region or account passes down the `parent` relations to the accounts and deals
 * below it. The stand-in PDP (e2e/stand-in-pdp.ts) answers from it. Not in the Docker image.
 */
import {
  ASSIGNMENTS,
  type Assignment,
  POLICY,
  type ResourceDefinition,
  TENANT,
  TUPLES,
  type Tuple,
} from '#src/policy';

/** One entry of the PDP's `/user-permissions` answer, for one resource instance. */
export interface PermissionEntry {
  tenant: { key: string };
  resource: { key: string; type: string; attributes: Record<string, never> };
  permissions: string[];
  roles: string[];
}

/** What `/user-permissions` narrows its answer to; each is optional, as in the PDP's API. */
export interface PermissionsQuery {
  tenants?: readonly string[] | undefined;
  resources?: readonly string[] | undefined;
  resourceTypes?: readonly string[] | undefined;
}

function typeOf(instance: string): string {
  return instance.split(':')[0] ?? '';
}

export class PermitModel {
  readonly #resources = new Map<string, ResourceDefinition>(POLICY.map((r) => [r.key, r]));
  readonly #assignments: readonly Assignment[];
  readonly #tuples: readonly Tuple[];

  constructor(assignments: readonly Assignment[] = ASSIGNMENTS, tuples: readonly Tuple[] = TUPLES) {
    this.#assignments = assignments;
    this.#tuples = tuples;
  }

  /** The user's roles on one instance (`deal:alder-spring`), held there or derived from above. */
  roles(user: string, instance: string): Set<string> {
    const roles = new Set(
      this.#assignments
        .filter((a) => a.user === user && a.resource_instance === instance)
        .map((a) => a.role),
    );
    const resource = this.#resources.get(typeOf(instance));
    if (resource?.parent === undefined) return roles;
    const parents = this.#tuples
      .filter((t) => t.object === instance && typeOf(t.subject) === resource.parent)
      .map((t) => t.subject);
    for (const parent of parents) {
      const parentRoles = this.roles(user, parent);
      for (const [role, { derivedFrom }] of Object.entries(resource.roles))
        if (derivedFrom !== undefined && parentRoles.has(derivedFrom)) roles.add(role);
    }
    return roles;
  }

  /** The user's permissions on one instance, as `type:action`. */
  permissions(user: string, instance: string): string[] {
    const type = typeOf(instance);
    const resource = this.#resources.get(type);
    if (resource === undefined) return [];
    const actions = new Set<string>();
    for (const role of this.roles(user, instance))
      for (const action of resource.roles[role]?.permissions ?? []) actions.add(action);
    return [...actions].sort().map((action) => `${type}:${action}`);
  }

  check(user: string, action: string, instance: string): boolean {
    return this.permissions(user, instance).includes(`${typeOf(instance)}:${action}`);
  }

  /** Every instance the user holds a role on, narrowed as the PDP narrows its answer. */
  userPermissions(user: string, query: PermissionsQuery = {}): Record<string, PermissionEntry> {
    const answer: Record<string, PermissionEntry> = {};
    if (query.tenants !== undefined && !query.tenants.includes(TENANT)) return answer;
    const instances = new Set([
      ...this.#tuples.flatMap((t) => [t.subject, t.object]),
      ...this.#assignments.map((a) => a.resource_instance),
    ]);
    for (const instance of [...instances].sort()) {
      const type = typeOf(instance);
      if (query.resources !== undefined && !query.resources.includes(instance)) continue;
      if (query.resourceTypes !== undefined && !query.resourceTypes.includes(type)) continue;
      const roles = this.roles(user, instance);
      if (roles.size === 0) continue;
      answer[instance] = {
        tenant: { key: TENANT },
        resource: { key: instance.slice(type.length + 1), type, attributes: {} },
        permissions: this.permissions(user, instance),
        roles: [...roles].sort(),
      };
    }
    return answer;
  }
}
