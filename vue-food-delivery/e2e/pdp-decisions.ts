/**
 * What the PDP answers for each demo user, as `Resource:action` pairs: the policy that
 * setup/policy.ts writes to Permit, spelled out. test/mock-pdp.test.ts keeps the two in step. The
 * mock PDP answers from this table, and the browser tests expect the UI to follow it.
 */
export const PDP_DECISIONS: Readonly<Record<string, readonly string[]>> = {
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

export const isAllowed = (user: string, action: string, resource: string): boolean =>
  (PDP_DECISIONS[user] ?? []).includes(`${resource}:${action}`);
