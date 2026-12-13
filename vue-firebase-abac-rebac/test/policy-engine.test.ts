import { describe, expect, it } from 'vitest';
import { assignRole, DECISION_CASES, demoState, isAllowed } from '#e2e/policy-engine';

describe('policy engine', () => {
  it.each(DECISION_CASES.map((c) => [c.why, JSON.stringify(c.query), c.allow, c.query] as const))(
    '%s: %s is %s',
    (_why, _label, allow, query) => {
      expect(isAllowed(demoState(), query)).toBe(allow);
    },
  );

  it('lets only the holder of Order#vendor on an order fulfill it (ReBAC)', () => {
    const state = demoState();
    assignRole(state, 'vendor1', 'vendor', 'Order:abcd1234');
    const fulfill = (user: string, key: string) =>
      isAllowed(state, {
        user: { key: user },
        action: 'fulfill',
        resource: { type: 'Order', key },
      });

    expect(fulfill('vendor1', 'abcd1234')).toBe(true);
    expect(fulfill('vendor2', 'abcd1234')).toBe(false);
    expect(fulfill('vendor1', 'ffff0000')).toBe(false);
    expect(fulfill('admin1', 'abcd1234')).toBe(true);
    // The instance role grants read and fulfill, nothing else.
    expect(
      isAllowed(state, {
        user: { key: 'vendor1' },
        action: 'deliver',
        resource: { type: 'Order', key: 'abcd1234', attributes: { cost: 10 } },
      }),
    ).toBe(false);
  });

  it('denies in another tenant and for unknown users', () => {
    const resource = { type: 'Meal', tenant: 'other' };
    expect(isAllowed(demoState(), { user: { key: 'admin1' }, action: 'read', resource })).toBe(
      false,
    );
    expect(
      isAllowed(demoState(), {
        user: { key: 'nobody' },
        action: 'read',
        resource: { type: 'Meal' },
      }),
    ).toBe(false);
  });

  it('treats a missing attribute as not matching a condition set', () => {
    const query = {
      user: { key: 'customer1' },
      action: 'create-with-free-delivery',
      resource: { type: 'Order' },
    };
    expect(isAllowed(demoState(), query)).toBe(false);
  });
});
