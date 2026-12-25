import type { Permit } from 'permitio';
import { vi } from 'vitest';

/**
 * A stand-in for the permitio SDK's `Permit` client, with a mock for each method the app calls.
 * Test files install it with:
 *
 *     vi.mock('permitio', async (original) => ({
 *       ...(await original<typeof import('permitio')>()),
 *       Permit: (await import('@/test/fake-permit')).FakePermit,
 *     }));
 *
 * It must not import the app's modules: the mock factory loads it while `permitio` loads.
 */
export function createFakePermit() {
  return {
    bulkCheck: vi.fn<Permit['bulkCheck']>(),
    elements: { loginAs: vi.fn<Permit['elements']['loginAs']>() },
    config: { apiContext: { environment: 'env-id-from-key' as string | null } },
    api: {
      ensureAccessLevel: vi.fn<Permit['api']['ensureAccessLevel']>(),
      users: {
        sync: vi.fn<Permit['api']['users']['sync']>(),
        getAssignedRoles:
          vi.fn<(params: { user: string; tenant: string }) => Promise<{ role: string }[]>>(),
        assignRole: vi.fn<Permit['api']['users']['assignRole']>(),
      },
      roleAssignments: { assign: vi.fn<Permit['api']['roleAssignments']['assign']>() },
    },
  };
}

export type FakePermitClient = ReturnType<typeof createFakePermit>;

/** A constructor that hands out one shared fake client, for `vi.mock('permitio')`. */
export const fakeClient: FakePermitClient = createFakePermit();
export const FakePermit = vi.fn(function FakePermit() {
  return fakeClient;
});
