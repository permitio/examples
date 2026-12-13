import { vi } from 'vitest';
import type { PermitClient } from '#backend/middleware/permissions/permit';
import { assignRole, type CheckQuery, demoState, isAllowed } from '#e2e/policy-engine';

type User = string | { key: string; attributes?: Record<string, unknown> };
type Resource = string | CheckQuery['resource'];

const toQuery = (user: User, action: string, resource: Resource): CheckQuery => ({
  user: typeof user === 'string' ? { key: user } : user,
  action,
  resource: typeof resource === 'string' ? { type: resource } : resource,
});

/**
 * Stands in for the SDK's `Permit` client: checks answer from setup/policy.ts through the policy
 * engine, and the API calls keep the roles and instance roles in memory. A test can replace any of
 * the mocks, or make it fail.
 */
export function fakePermit() {
  const state = demoState();
  const fake = {
    state,
    check: vi.fn(async (user: User, action: string, resource: Resource) =>
      isAllowed(state, toQuery(user, action, resource)),
    ),
    api: {
      users: {
        sync: vi.fn(async (user: { key: string }) => ({ ...user })),
        getAssignedRoles: vi.fn(async ({ user }: { user: string }) => [
          ...[...(state.roles.get(user) ?? [])].map((role) => ({ role })),
          ...[...state.instanceRoles]
            .filter(([, holders]) => [...holders].some((h) => h.startsWith(`${user}#`)))
            .map(([instance]) => ({ role: 'vendor', resource_instance: instance })),
        ]),
      },
      roleAssignments: {
        assign: vi.fn(
          async (assignment: { user: string; role: string; resource_instance?: string }) => {
            assignRole(state, assignment.user, assignment.role, assignment.resource_instance);
            return assignment;
          },
        ),
      },
      resourceInstances: {
        create: vi.fn(async (instance: { key: string; resource: string }) => instance),
      },
    },
  };
  return fake;
}

export type FakePermit = ReturnType<typeof fakePermit>;
export const asClient = (fake: FakePermit) => fake as unknown as PermitClient;
