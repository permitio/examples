import { describe, expect, it } from 'vitest';
import { PermitModel } from '#e2e/permit-model';
import { DEALS } from '#src/demo-data';

// The stand-in PDP's answers for the demo users. A PDP running the policy that setup writes gave
// the same answers (the README's table of who sees what).

const model = new PermitModel();

/** The deals the user may read, each with the deal actions it may take. */
function dealPermissions(user: string): Record<string, string[]> {
  const answer = model.userPermissions(user, { resourceTypes: ['deal'] });
  return Object.fromEntries(Object.entries(answer).map(([key, entry]) => [key, entry.permissions]));
}

const ALL = ['deal:read', 'deal:read_discount', 'deal:read_price'];

describe('the policy over the demo roles', () => {
  it('gives an analyst of both regions every deal, prices included', () => {
    expect(dealPermissions('analyst@example.com')).toEqual(
      Object.fromEntries(DEALS.map(({ id }) => [`deal:${id}`, ALL])),
    );
  });

  it("gives a rep its region's deals, and a manager its account's prices", () => {
    expect(dealPermissions('manager@example.com')).toEqual({
      'deal:alder-annual': ALL,
      'deal:alder-spring': ALL,
      'deal:birch-fleet': ['deal:read'],
    });
  });

  it('gives a rep in the Americas read on its deals only', () => {
    expect(dealPermissions('rep@example.com')).toEqual({
      'deal:cedar-clinics': ['deal:read'],
      'deal:dune-holiday': ['deal:read'],
    });
  });

  it('gives a user with no role nothing', () => {
    expect(model.userPermissions('guest@example.com')).toEqual({});
    expect(model.check('guest@example.com', 'read', 'deal:alder-spring')).toBe(false);
  });

  it('derives roles down both levels: region, account, deal', () => {
    expect([...model.roles('manager@example.com', 'account:birch')]).toEqual(['rep']);
    expect([...model.roles('manager@example.com', 'deal:alder-spring')].sort()).toEqual([
      'manager',
      'rep',
    ]);
  });
});

describe('the user-permissions query', () => {
  it('narrows the answer to the instances, types and tenant asked for', () => {
    const user = 'manager@example.com';
    expect(Object.keys(model.userPermissions(user, { resources: ['deal:birch-fleet'] }))).toEqual([
      'deal:birch-fleet',
    ]);
    expect(Object.keys(model.userPermissions(user, { resourceTypes: ['region'] }))).toEqual([
      'region:emea',
    ]);
    expect(model.userPermissions(user, { tenants: ['other'] })).toEqual({});
  });

  it('answers each entry in the PDP shape', () => {
    expect(model.userPermissions('rep@example.com')['deal:dune-holiday']).toEqual({
      tenant: { key: 'default' },
      resource: { key: 'dune-holiday', type: 'deal', attributes: {} },
      permissions: ['deal:read'],
      roles: ['rep'],
    });
  });
});
