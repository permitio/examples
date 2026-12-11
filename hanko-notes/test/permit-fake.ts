/**
 * A stand-in for the Permit SDK client, the one boundary the tests mock besides Hanko's keys. Each
 * test file replaces the `permitio` module with:
 *
 *     vi.mock('permitio', async (original) => withFakePermit(await original()));
 *
 * Every method is a `vi.fn`; vitest's `mockReset` restores the defaults below before each test.
 */
import { vi } from 'vitest';

/** An error shaped like the SDK's `PermitApiError` for an API answer with this status. */
export function permitApiError(status: number, message = `Permit answered ${status}`): Error {
  return Object.assign(new Error(message), { response: { status, data: { message } } });
}

const ok = async (..._args: unknown[]): Promise<unknown> => ({});

export const permitFake = {
  check: vi.fn(async (..._args: unknown[]) => true),
  api: {
    users: {
      get: vi.fn(async (..._args: unknown[]): Promise<unknown> => {
        throw permitApiError(404);
      }),
      sync: vi.fn(ok),
    },
    roleAssignments: { assign: vi.fn(ok) },
    tenants: { create: vi.fn(ok) },
    resources: { create: vi.fn(ok), update: vi.fn(ok) },
    roles: { create: vi.fn(ok), update: vi.fn(ok) },
    conditionSets: { create: vi.fn(ok), update: vi.fn(ok) },
    conditionSetRules: { create: vi.fn(ok) },
  },
};

/** The `permitio` module with `Permit` replaced by a class whose instances are `permitFake`. */
export function withFakePermit<T extends object>(actual: T): T {
  class Permit {
    constructor() {
      // oxlint-disable-next-line no-constructor-return -- every client the app makes is the fake
      return permitFake;
    }
  }
  return { ...actual, Permit };
}
