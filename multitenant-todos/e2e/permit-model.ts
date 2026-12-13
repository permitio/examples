/**
 * An in-memory stand-in for a Permit environment running the example's policy (src/policy.ts): it
 * keeps users, tenants and role assignments, and answers checks and `getUserPermissions` the way
 * the PDP does. The unit tests' fake SDK (test/fake-permit.ts) and the browser test's mock server
 * (e2e/mock-permit.ts) both use it. Not in the Docker image.
 */
import { ROLES, roleAllows } from '#src/policy';

export interface Assignment {
  user: string;
  role: string;
  tenant: string;
}

/** What the PDP's `/user-permissions` answers for one tenant. */
export interface TenantEntry {
  tenant: { key: string; attributes: Record<string, never> };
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
  readonly tenants = new Map<string, string>();
  readonly assignments: Assignment[] = [];

  /** Creates or updates the user; answers whether it was new. */
  syncUser(user: { key: string } & Record<string, unknown>): boolean {
    const created = !this.users.has(user.key);
    this.users.set(user.key, user);
    return created;
  }

  createTenant(key: string, name: string): void {
    if (this.tenants.has(key)) throw new ModelError(409, `Tenant ${key} exists already`);
    this.tenants.set(key, name);
  }

  updateTenant(key: string, name: string): void {
    if (!this.tenants.has(key)) throw new ModelError(404, `No tenant ${key}`);
    this.tenants.set(key, name);
  }

  /** Deletes the tenant and every role assigned in it. */
  deleteTenant(key: string): void {
    if (!this.tenants.delete(key)) throw new ModelError(404, `No tenant ${key}`);
    for (let i = this.assignments.length - 1; i >= 0; i -= 1)
      if (this.assignments[i]?.tenant === key) this.assignments.splice(i, 1);
  }

  assign(assignment: Assignment): void {
    if (!this.users.has(assignment.user)) throw new ModelError(404, `No user ${assignment.user}`);
    if (!this.tenants.has(assignment.tenant))
      throw new ModelError(404, `No tenant ${assignment.tenant}`);
    if (!ROLES.some((r) => r.key === assignment.role))
      throw new ModelError(404, `No role ${assignment.role}`);
    const same = (a: Assignment) =>
      a.user === assignment.user && a.role === assignment.role && a.tenant === assignment.tenant;
    if (this.assignments.some(same)) throw new ModelError(409, 'The role is assigned already');
    this.assignments.push({ ...assignment });
  }

  rolesOf(user: string, tenant: string): string[] {
    return this.assignments
      .filter((a) => a.user === user && a.tenant === tenant)
      .map((a) => a.role);
  }

  check(
    user: string,
    action: string,
    resource: { type: string; tenant?: string | undefined },
  ): boolean {
    if (resource.tenant === undefined) return false;
    const permission = `${resource.type}:${action}`;
    return this.rolesOf(user, resource.tenant).some((role) => roleAllows(role, permission));
  }

  /** The user's tenants, each with the permissions its roles grant. */
  userPermissions(user: string): Record<string, TenantEntry> {
    const result: Record<string, TenantEntry> = {};
    const tenants = new Set(this.assignments.filter((a) => a.user === user).map((a) => a.tenant));
    for (const tenant of tenants) {
      const roles = this.rolesOf(user, tenant);
      const permissions = new Set(
        ROLES.filter((r) => roles.includes(r.key)).flatMap((r) => [...r.permissions]),
      );
      result[`__tenant:${tenant}`] = {
        tenant: { key: tenant, attributes: {} },
        permissions: [...permissions],
        roles,
      };
    }
    return result;
  }
}
