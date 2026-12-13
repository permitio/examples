/**
 * A stand-in for the Permit SDK client, the one boundary the tests mock. test/setup.ts replaces the
 * `permitio` module's `Permit` class with one whose instances are `permitFake`.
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
      list: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ data: [], page_count: 0 })),
      sync: vi.fn(ok),
      assignRole: vi.fn(ok),
    },
    resources: { create: vi.fn(ok), update: vi.fn(ok) },
    resourceAttributes: { create: vi.fn(ok), update: vi.fn(ok) },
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
