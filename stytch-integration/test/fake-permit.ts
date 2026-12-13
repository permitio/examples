import type { RoleAssignmentRead, RoleRead, TenantRead, UserRead } from 'permitio';
import { vi } from 'vitest';
import { PermitState } from '#e2e/permit-state';
import type { PermitClient } from '#src/permit';

/** A stand-in for the Permit SDK, in memory, that answers checks from the example's policy. */
export function fakePermit(state = new PermitState()) {
  const tenantRead = (key: string) => state.tenant(key) as TenantRead;
  const permit = {
    bulkCheck: vi.fn(async (checks: Parameters<PermitClient['bulkCheck']>[0]) =>
      checks.map((c) => {
        const user = typeof c.user === 'string' ? c.user : c.user.key;
        const resource =
          typeof c.resource === 'string' ? { type: c.resource, tenant: 'default' } : c.resource;
        return state.decide(user, String(c.action), resource.type, resource.tenant ?? 'default');
      }),
    ),
    api: {
      users: {
        list: vi.fn(async () => {
          const data = state.listUsers() as unknown as UserRead[];
          return { data, total_count: data.length, page_count: 1 };
        }),
        sync: vi.fn(async (user: { key: string; email?: string }) => {
          const created = state.syncUser(user);
          return { user: { ...user, id: user.key } as UserRead, created };
        }),
        delete: vi.fn(async (key: string) => state.deleteUser(key)),
        getAssignedRoles: vi.fn(async ({ user, tenant }: { user: string; tenant?: string }) =>
          state
            .rolesOf(user, tenant ?? 'default')
            .map((role) => ({ user, role, tenant }) as RoleAssignmentRead),
        ),
        assignRole: vi.fn(async ({ user, role, tenant }) => {
          state.assign(user, role, tenant);
          return { user, role, tenant } as RoleAssignmentRead;
        }),
        unassignRole: vi.fn(async ({ user, role, tenant }) => state.unassign(user, role, tenant)),
      },
      tenants: {
        list: vi.fn(async () => [...state.tenants.values()] as TenantRead[]),
        get: vi.fn(async (key: string) => tenantRead(key)),
        create: vi.fn(async ({ key, name }: { key: string; name: string }) => {
          state.tenants.set(key, { key, name });
          return tenantRead(key);
        }),
        update: vi.fn(async (key: string, { name }: { name?: string }) => {
          const tenant = state.tenant(key);
          state.tenants.set(key, { key, name: name ?? tenant.name });
          return tenantRead(key);
        }),
        delete: vi.fn(async (key: string) => state.deleteTenant(key)),
      },
      roles: {
        list: vi.fn(async () => state.roleKeys.map((key) => ({ key, name: key }) as RoleRead)),
      },
    },
  };
  return { permit: permit as unknown as PermitClient & typeof permit, state };
}
