/**
 * An in-memory stand-in for a Permit environment running the example's policy (src/policy.ts): it
 * keeps users, tenants, ticket instances and role assignments, and answers checks and
 * `getUserPermissions` the way the PDP does. The unit tests' fake SDK (test/fake-permit.ts) and the
 * visual test's mock server (e2e/mock-permit.ts) both use it. Not in the Docker image.
 */
import { instanceRoleAllows, roleAllows, TICKET, TICKET_ACTIONS } from '#src/policy';

export interface Assignment {
  user: string;
  role: string;
  tenant: string;
  resource_instance?: string;
}

export interface CheckResource {
  type: string;
  key?: string | undefined;
  tenant?: string | undefined;
}

/** What the PDP's `/user-permissions` answers for one tenant or one resource instance. */
export interface PermissionEntry {
  tenant: { key: string };
  resource?: { key: string; type: string; attributes: Record<string, never> };
  permissions: string[];
  roles: string[];
}

/** Thrown for a write the real API would refuse; the mock server answers it with `status`. */
export class ModelError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class PermitModel {
  readonly users = new Map<string, Record<string, unknown>>();
  readonly tenants = new Map<string, string>([['default', 'Default Tenant']]);
  /** Ticket key → tenant. */
  readonly instances = new Map<string, string>();
  readonly assignments: Assignment[] = [];

  syncUser(user: { key: string } & Record<string, unknown>): boolean {
    const created = !this.users.has(user.key);
    this.users.set(user.key, user);
    return created;
  }

  createTenant(key: string, name: string): void {
    if (this.tenants.has(key)) throw new ModelError(409, `Tenant ${key} exists already`);
    this.tenants.set(key, name);
  }

  createInstance(resource: string, key: string, tenant: string): void {
    if (resource !== TICKET) throw new ModelError(404, `No resource ${resource}`);
    if (!this.tenants.has(tenant)) throw new ModelError(404, `No tenant ${tenant}`);
    if (this.instances.has(key)) throw new ModelError(409, `${resource}:${key} exists already`);
    this.instances.set(key, tenant);
  }

  /** Deletes `Ticket:<key>` and the roles held on it. */
  deleteInstance(instance: string): void {
    const [resource, key = ''] = instance.split(':');
    if (resource !== TICKET || !this.instances.delete(key))
      throw new ModelError(404, `No resource instance ${instance}`);
    for (let i = this.assignments.length - 1; i >= 0; i -= 1)
      if (this.assignments[i]?.resource_instance === instance) this.assignments.splice(i, 1);
  }

  assign(assignment: Assignment): void {
    if (!this.users.has(assignment.user)) throw new ModelError(404, `No user ${assignment.user}`);
    if (!this.tenants.has(assignment.tenant))
      throw new ModelError(404, `No tenant ${assignment.tenant}`);
    if (assignment.resource_instance !== undefined) {
      const key = assignment.resource_instance.split(':')[1] ?? '';
      if (!this.instances.has(key))
        throw new ModelError(404, `No resource instance ${assignment.resource_instance}`);
    }
    const same = (a: Assignment) =>
      a.user === assignment.user &&
      a.role === assignment.role &&
      a.tenant === assignment.tenant &&
      a.resource_instance === assignment.resource_instance;
    if (this.assignments.some(same)) throw new ModelError(409, 'The role is assigned already');
    this.assignments.push(assignment);
  }

  assignmentsOf(user: string, tenant?: string): Assignment[] {
    return this.assignments.filter(
      (a) => a.user === user && (tenant === undefined || a.tenant === tenant),
    );
  }

  private tenantRoles(user: string, tenant: string): string[] {
    return this.assignmentsOf(user, tenant)
      .filter((a) => a.resource_instance === undefined)
      .map((a) => a.role);
  }

  private instanceRoles(user: string, key: string): string[] {
    return this.assignments
      .filter((a) => a.user === user && a.resource_instance === `${TICKET}:${key}`)
      .map((a) => a.role);
  }

  check(user: string, action: string, resource: CheckResource): boolean {
    if (resource.type !== TICKET) return false;
    const tenant = resource.key === undefined ? resource.tenant : this.instances.get(resource.key);
    if (tenant === undefined || (resource.tenant !== undefined && resource.tenant !== tenant))
      return false;
    if (this.tenantRoles(user, tenant).some((role) => roleAllows(role, action))) return true;
    return (
      resource.key !== undefined &&
      this.instanceRoles(user, resource.key).some((role) => instanceRoleAllows(role, action))
    );
  }

  /** The user's tenants and the tickets it holds a role on, limited to `tenants` when given. */
  userPermissions(user: string, tenants?: readonly string[]): Record<string, PermissionEntry> {
    const result: Record<string, PermissionEntry> = {};
    const inScope = (tenant: string) => tenants === undefined || tenants.includes(tenant);
    for (const tenant of new Set(this.assignmentsOf(user).map((a) => a.tenant))) {
      const roles = this.tenantRoles(user, tenant);
      if (!inScope(tenant) || roles.length === 0) continue;
      const permissions = TICKET_ACTIONS.filter((action) =>
        roles.some((role) => roleAllows(role, action)),
      ).map((action) => `${TICKET}:${action}`);
      result[`__tenant:${tenant}`] = { tenant: { key: tenant }, permissions, roles };
    }
    for (const [key, tenant] of this.instances) {
      const roles = this.instanceRoles(user, key);
      if (!inScope(tenant) || roles.length === 0) continue;
      const permissions = TICKET_ACTIONS.filter((action) =>
        roles.some((role) => instanceRoleAllows(role, action)),
      ).map((action) => `${TICKET}:${action}`);
      result[`${TICKET}:${key}`] = {
        tenant: { key: tenant },
        resource: { key, type: TICKET, attributes: {} },
        permissions,
        roles,
      };
    }
    return result;
  }
}
