/**
 * What the tests' stand-ins for Permit remember: tenants, users and role assignments, in memory,
 * with the roles of src/policy.ts. The unit tests' fake SDK (test/fake-permit.ts) and the browser
 * test's HTTP mock (e2e/mock-permit.ts) both keep their state here, and answer checks from it the
 * way a PDP running the example's policy would.
 */
import { RESOURCE_KEY, ROLES, roleAllows } from '#src/policy';

export interface StoredUser {
  key: string;
  email?: string | undefined;
  first_name?: string | undefined;
  last_name?: string | undefined;
}

/** A missing user or tenant: the stand-ins answer it the way Permit's API does, with a 404. */
export class NotFound extends Error {
  override name = 'NotFound';
  readonly response = { status: 404, data: { error_code: 'NOT_FOUND' } };
}

export class PermitState {
  readonly tenants = new Map<string, { key: string; name: string }>();
  readonly users = new Map<string, StoredUser>();
  /** `user` → `tenant` → roles. */
  readonly assignments = new Map<string, Map<string, Set<string>>>();
  readonly roleKeys: string[] = ROLES.map((r) => r.key);

  tenant(key: string) {
    const found = this.tenants.get(key);
    if (found === undefined) throw new NotFound(`No tenant ${key}`);
    return found;
  }

  deleteTenant(key: string): void {
    this.tenant(key);
    this.tenants.delete(key);
    for (const byTenant of this.assignments.values()) byTenant.delete(key);
  }

  /** Creates or replaces the user; says whether it was new. */
  syncUser(user: StoredUser): boolean {
    const created = !this.users.has(user.key);
    this.users.set(user.key, { ...user });
    return created;
  }

  deleteUser(key: string): void {
    if (!this.users.delete(key)) throw new NotFound(`No user ${key}`);
    this.assignments.delete(key);
  }

  rolesOf(user: string, tenant: string): string[] {
    return [...(this.assignments.get(user)?.get(tenant) ?? [])];
  }

  assign(user: string, role: string, tenant: string): void {
    if (!this.users.has(user)) throw new NotFound(`No user ${user}`);
    this.tenant(tenant);
    if (!this.roleKeys.includes(role)) throw new NotFound(`No role ${role}`);
    const byTenant = this.assignments.get(user) ?? new Map<string, Set<string>>();
    byTenant.set(tenant, (byTenant.get(tenant) ?? new Set()).add(role));
    this.assignments.set(user, byTenant);
  }

  unassign(user: string, role: string, tenant: string): void {
    this.assignments.get(user)?.get(tenant)?.delete(role);
  }

  /** The users with the tenants they have roles in, the shape of Permit's user list. */
  listUsers() {
    return [...this.users.values()].map((u) => ({
      ...u,
      id: u.key,
      associated_tenants: [...(this.assignments.get(u.key) ?? new Map<string, Set<string>>())]
        .filter(([, roles]) => roles.size > 0)
        .map(([tenant, roles]) => ({ tenant, roles: [...roles], status: 'active' })),
    }));
  }

  /** May the user take the action on a document in the tenant? */
  decide(user: string, action: string, resourceType: string, tenant: string): boolean {
    if (resourceType !== RESOURCE_KEY) return false;
    return this.rolesOf(user, tenant).some((role) => roleAllows(role, action));
  }
}
