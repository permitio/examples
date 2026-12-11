import { vi } from 'vitest';
import type { PermitClient } from '#src/permit';
import { CARD, type Role, roles, TENANT } from '#src/policy';

/**
 * A stand-in for the Permit SDK: it keeps role assignments in memory and answers checks the way a
 * PDP running the example's policy would, from the roles' permissions in `src/policy.ts`.
 */
export function fakePermit(initial: Record<string, Role[]> = {}) {
  const assignments = new Map<string, Set<string>>(
    Object.entries(initial).map(([user, list]) => [user, new Set(list)]),
  );
  const rolesOf = (user: string) => {
    let set = assignments.get(user);
    if (set === undefined) {
      set = new Set();
      assignments.set(user, set);
    }
    return set;
  };

  const check = vi.fn(async (user: unknown, action: unknown, resource: unknown) => {
    const { type, tenant } = resource as { type: string; tenant: string };
    if (type !== CARD || tenant !== TENANT || typeof user !== 'string') return false;
    const permission = `${CARD}:${String(action)}`;
    return roles.some(
      (role) =>
        rolesOf(user).has(role.key) && (role.permissions as readonly string[]).includes(permission),
    );
  });

  const users = {
    sync: vi.fn(async (user: { key: string; email?: string }) => ({ user, created: true })),
    getAssignedRoles: vi.fn(async ({ user }: { user: string; tenant?: string }) =>
      [...rolesOf(user)].map((role) => ({ user, role, tenant: TENANT })),
    ),
    assignRole: vi.fn(async ({ user, role }: { user: string; role: string; tenant?: string }) => {
      rolesOf(user).add(role);
      return { user, role, tenant: TENANT };
    }),
    unassignRole: vi.fn(async ({ user, role }: { user: string; role: string; tenant?: string }) => {
      rolesOf(user).delete(role);
    }),
  };

  const client = { check, api: { users } } as unknown as PermitClient;
  return { client, check, users, assignments };
}

/** An error shaped like the SDK's PermitApiError, with an HTTP answer. */
export function apiError(status: number, data: unknown = { message: 'failed' }): Error {
  return Object.assign(new Error('Request failed'), { response: { status, data } });
}
