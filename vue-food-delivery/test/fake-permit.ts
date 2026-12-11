import { vi } from 'vitest';
import type { PermitClient } from '#server/permit';

type Decide = (user: string, action: string, resource: string) => boolean;

/** The policy the setup script writes, as a lookup table: what each demo role may do. */
const DEMO_POLICY: Record<string, readonly string[]> = {
  customer1: ['Meal:read', 'Order:create', 'Order:read'],
  vendor1: ['Meal:create', 'Meal:read', 'Meal:delete', 'Order:read', 'Order:fulfill'],
  rider1: ['Order:read', 'Order:deliver'],
  admin1: [
    'Meal:create',
    'Meal:read',
    'Meal:delete',
    'Order:create',
    'Order:read',
    'Order:fulfill',
    'Order:assign-rider',
    'Order:deliver',
  ],
};

const typeOf = (resource: unknown) =>
  typeof resource === 'string' ? resource : (resource as { type: string }).type;

/**
 * Stands in for the SDK's `Permit` client (`check` and `bulkCheck`). By default it answers from the
 * demo policy; a test can replace `decide`, or make the calls fail.
 */
export function fakePermit() {
  const fake = {
    decide: vi.fn<Decide>((user, action, resource) =>
      (DEMO_POLICY[user] ?? []).includes(`${resource}:${action}`),
    ),
    check: vi.fn(async (user: unknown, action: string, resource: unknown) =>
      fake.decide(String(user), action, typeOf(resource)),
    ),
    bulkCheck: vi.fn(async (queries: Array<{ user: unknown; action: string; resource: unknown }>) =>
      queries.map((query) => fake.decide(String(query.user), query.action, typeOf(query.resource))),
    ),
  };
  return fake;
}

export type FakePermit = ReturnType<typeof fakePermit>;
export const asClient = (fake: FakePermit) => fake as unknown as PermitClient;
