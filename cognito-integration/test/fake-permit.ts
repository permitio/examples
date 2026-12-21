import type { Permit, RoleAssignmentRead, UserCreate, UserRead } from 'permitio';
import { vi } from 'vitest';
import type { PermitClient } from '#src/permit';
import { type Action, RESOURCE_KEY, roleAllows } from '#src/policy';

type Users = Permit['api']['users'];

function userKeyOf(user: Parameters<Permit['check']>[0]): string {
  return typeof user === 'string' ? user : user.key;
}

/**
 * A stand-in for the Permit SDK that keeps users and their default-tenant roles in memory and
 * answers checks the way a PDP running the example's policy would, from ROLES.
 */
export function fakePermit(initialRoles: Record<string, string[]> = {}) {
  const roles = new Map(Object.entries(initialRoles));
  const users = new Map<string, UserCreate>();

  const answer = (user: Parameters<Permit['check']>[0], action: string, resource: unknown) => {
    if (resource !== RESOURCE_KEY) return false;
    return (roles.get(userKeyOf(user)) ?? []).some((role) => roleAllows(role, action as Action));
  };

  const check = vi.fn<Permit['check']>(async (user, action, resource) =>
    answer(user, String(action), resource),
  );
  const bulkCheck = vi.fn<Permit['bulkCheck']>(async (checks) =>
    checks.map((c) => answer(c.user, String(c.action), c.resource)),
  );
  const sync = vi.fn(async (user: UserCreate) => {
    const created = !users.has(user.key);
    users.set(user.key, user);
    return { user: { ...user, id: user.key } as UserRead, created };
  }) as unknown as Users['sync'] & ReturnType<typeof vi.fn>;
  const getAssignedRoles = vi.fn(async ({ user }: { user: string }) =>
    (roles.get(user) ?? []).map(
      (role) => ({ role, user, tenant: 'default' }) as RoleAssignmentRead,
    ),
  ) as unknown as Users['getAssignedRoles'] & ReturnType<typeof vi.fn>;
  const assignRole = vi.fn<Users['assignRole']>(async ({ user, role }) => {
    roles.set(user, [...(roles.get(user) ?? []), role]);
    return { role, user, tenant: 'default' } as RoleAssignmentRead;
  });

  const permit = {
    check,
    bulkCheck,
    api: { users: { sync, getAssignedRoles, assignRole } },
  } satisfies PermitClient;
  return { permit, users, roles };
}
