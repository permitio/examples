import { vi } from 'vitest';
import { isAllowed } from '#e2e/pdp-decisions';
import type { PermitClient } from '#backend/permit';

type Decide = (user: string, action: string, resource: string) => boolean;

const typeOf = (resource: unknown) =>
  typeof resource === 'string' ? resource : (resource as { type: string }).type;

/**
 * Stands in for the SDK's `Permit` client (`check`). By default it answers from the demo policy
 * (e2e/pdp-decisions.ts); a test can replace `decide`, or make the call fail.
 */
export function fakePermit() {
  const fake = {
    decide: vi.fn<Decide>(isAllowed),
    check: vi.fn(async (user: unknown, action: string, resource: unknown) =>
      fake.decide(String(user), action, typeOf(resource)),
    ),
  };
  return fake;
}

export type FakePermit = ReturnType<typeof fakePermit>;
export const asClient = (fake: FakePermit) => fake as unknown as PermitClient;
