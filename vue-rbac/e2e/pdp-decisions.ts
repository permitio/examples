/**
 * What the PDP answers for each demo user, as `Resource:action` pairs: the policy that
 * setup/policy.ts writes to Permit, spelled out. test/mock-pdp.test.ts keeps the two in step. The
 * mock PDP and the unit tests' fake Permit client answer from this table.
 */
export const PDP_DECISIONS: Readonly<Record<string, readonly string[]>> = {
  customer1: ['Meal:read', 'Order:read', 'Order:create'],
  rider1: ['Meal:read', 'Order:read', 'Order:deliver'],
  vendor1: [
    'Meal:read',
    'Meal:create',
    'Meal:update',
    'Meal:delete',
    'Order:read',
    'Order:fulfill',
  ],
  admin1: [
    'Meal:create',
    'Meal:read',
    'Meal:update',
    'Meal:delete',
    'Order:create',
    'Order:read',
    'Order:fulfill',
    'Order:assign-rider',
    'Order:deliver',
  ],
};

export const isAllowed = (user: string, action: string, resource: string): boolean =>
  (PDP_DECISIONS[user] ?? []).includes(`${resource}:${action}`);
