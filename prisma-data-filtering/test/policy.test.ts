import { describe, expect, it } from 'vitest';
import { DEMO_USERS } from '#src/demo-data';
import {
  ASSIGNMENTS,
  INSTANCES,
  MASKED_DEAL_FIELDS,
  POLICY,
  toResourceCreate,
  TUPLES,
} from '#src/policy';

const instanceIds = new Set(INSTANCES.map((i) => `${i.resource}:${i.key}`));

describe('the policy setup writes', () => {
  it("names a parent's role in each derived role, linked by the parent relation", () => {
    const deal = toResourceCreate(POLICY[2]!);
    expect(deal.relations).toEqual({ parent: 'account' });
    expect(deal.roles).toMatchObject({
      manager: {
        permissions: ['read', 'read_price', 'read_discount'],
        granted_to: {
          users_with_role: [
            { role: 'manager', on_resource: 'account', linked_by_relation: 'parent' },
          ],
        },
      },
    });
  });

  it('gives a resource without a parent no relations and no derived roles', () => {
    const region = toResourceCreate(POLICY[0]!);
    expect(region).not.toHaveProperty('relations');
    expect(JSON.stringify(region)).not.toContain('granted_to');
  });

  it('derives every role from a role its parent has', () => {
    for (const resource of POLICY)
      for (const role of Object.values(resource.roles)) {
        if (role.derivedFrom === undefined) continue;
        const parent = POLICY.find((r) => r.key === resource.parent);
        expect(parent?.roles).toHaveProperty(role.derivedFrom);
      }
  });

  it('defines the actions that guard the masked fields', () => {
    const deal = POLICY.find((r) => r.key === 'deal');
    for (const action of Object.values(MASKED_DEAL_FIELDS))
      expect(deal?.actions).toHaveProperty(action);
  });

  it('refers only to instances it creates', () => {
    for (const { subject, object } of TUPLES) {
      expect(instanceIds).toContain(subject);
      expect(instanceIds).toContain(object);
    }
    for (const { resource_instance } of ASSIGNMENTS)
      expect(instanceIds).toContain(resource_instance);
  });

  it("assigns only the roles that the instance's resource has", () => {
    for (const { role, resource_instance } of ASSIGNMENTS) {
      const resource = POLICY.find((r) => r.key === resource_instance.split(':')[0]);
      expect(resource?.roles).toHaveProperty(role);
    }
    expect(ASSIGNMENTS).toHaveLength(DEMO_USERS.flatMap((u) => u.grants).length);
  });
});
