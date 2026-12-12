import { describe, expect, it } from 'vitest';

import { loadDataset } from '#src/data';
import {
  addAllowedVisitRule,
  ALLOWED_VISIT_RULE,
  clearExampleData,
  flatSync,
  graphSync,
  syncUser,
} from '#src/sync';
import { fakeApi } from '#test/fakes';

const data = loadDataset();

describe('clearExampleData', () => {
  it("deletes the example's relationships and instances and leaves other types alone", async () => {
    const { api, named } = fakeApi({
      tuples: [
        { subject: 'diagnosis:d1', relation: 'part', object: 'visit:1' },
        { subject: 'bool_mark:1', relation: 'non_concealed_visit', object: 'visit:1' },
        { subject: 'folder:a', relation: 'parent', object: 'document:b' },
      ],
      instances: { visit: [{ key: '1' }], diagnosis: [{ key: 'd1' }], document: [{ key: 'b' }] },
    });
    const writes = await clearExampleData(api);
    expect(named('relationshipTuples.delete').map((c) => c.arg)).toEqual([
      { subject: 'diagnosis:d1', relation: 'part', object: 'visit:1' },
      { subject: 'bool_mark:1', relation: 'non_concealed_visit', object: 'visit:1' },
    ]);
    expect(named('resourceInstances.delete').map((c) => c.arg)).toEqual([
      'visit:1',
      'diagnosis:d1',
    ]);
    expect(named('resourceInstances.list').map((c) => c.arg)).toEqual(
      ['visit', 'diagnosis', 'practitioner', 'bool_mark'].map((resource) => ({
        resource,
        page: 1,
        perPage: 100,
      })),
    );
    expect(named('conditionSetRules.delete')).toEqual([]);
    expect(writes).toBe(4);
  });

  it('reads every page', async () => {
    const instances = Array.from({ length: 250 }, (_, i) => ({ key: String(i) }));
    const { api, named } = fakeApi({ instances: { practitioner: instances } });
    await clearExampleData(api);
    expect(named('resourceInstances.delete')).toHaveLength(250);
    const pages = named('resourceInstances.list').filter(
      (c) => (c.arg as { resource: string }).resource === 'practitioner',
    );
    expect(pages).toHaveLength(3);
  });

  it("deletes the foreign-key approach's rule when Permit has it", async () => {
    const { api, named } = fakeApi({
      rules: [
        { user_set: '__autogen_user', resource_set: 'allowed_visit', permission: 'visit:read' },
      ],
    });
    expect(await clearExampleData(api)).toBe(1);
    expect(named('conditionSetRules.list')[0]?.arg).toEqual({
      userSetKey: '__autogen_user',
      resourceSetKey: 'allowed_visit',
    });
    expect(named('conditionSetRules.delete').map((c) => c.arg)).toEqual([ALLOWED_VISIT_RULE]);
  });

  it('keeps a rule on the same sets for another permission', async () => {
    const { api, named } = fakeApi({
      rules: [{ user_set: '__autogen_user', resource_set: 'allowed_visit', permission: 'visit:x' }],
    });
    await clearExampleData(api);
    expect(named('conditionSetRules.delete')).toEqual([]);
  });
});

describe('syncUser', () => {
  it('creates fga_user and gives it the user role in the default tenant', async () => {
    const { api, named } = fakeApi();
    await syncUser(api);
    expect(named('users.sync')[0]?.arg).toEqual({ key: 'fga_user', email: 'fga@user.app' });
    expect(named('users.assignRole')[0]?.arg).toEqual({
      user: 'fga_user',
      role: 'user',
      tenant: 'default',
    });
  });
});

describe('flatSync', () => {
  it('creates every diagnosis and practitioner with its attributes, and no visit', async () => {
    const { api, named } = fakeApi();
    const writes = await flatSync(api, data);
    const created = named('resourceInstances.create').map((c) => c.arg);
    expect(created).toContainEqual({
      resource: 'diagnosis',
      key: 'y2777',
      tenant: 'default',
      attributes: { id: 'y2777', concealment: true },
    });
    expect(created).toContainEqual({
      resource: 'practitioner',
      key: '999999',
      tenant: 'default',
      attributes: { practitioner_id: '999999', is_advertised: false },
    });
    expect(created).toHaveLength(10);
    expect(writes).toBe(10);
  });
});

describe('graphSync', () => {
  it('links bool_mark:1 only to what passes its own condition', async () => {
    const { api, named } = fakeApi();
    const writes = await graphSync(api, data);
    const tuples = named('relationshipTuples.create').map(
      (c) => c.arg as { subject: string; relation: string; object: string },
    );
    const fromMark = tuples.filter((t) => t.subject === 'bool_mark:1').map((t) => t.object);
    expect(fromMark).not.toContain('diagnosis:y2777');
    expect(fromMark).not.toContain('practitioner:999999');
    expect(fromMark).not.toContain('visit:456');
    expect(fromMark).toContain('visit:123');
    expect(tuples).toContainEqual({
      subject: 'diagnosis:y3500',
      relation: 'part',
      object: 'visit:102',
      tenant: 'default',
    });
    expect(tuples).toContainEqual({
      subject: 'practitioner:888888',
      relation: 'owner',
      object: 'visit:102',
      tenant: 'default',
    });
    expect(named('users.assignRole')[0]?.arg).toEqual({
      user: 'fga_user',
      role: 'allowed_user',
      tenant: 'default',
      resource_instance: 'bool_mark:1',
    });
    // 17 instances, 27 relationships and one role assignment.
    expect(named('resourceInstances.create')).toHaveLength(17);
    expect(tuples).toHaveLength(27);
    expect(writes).toBe(45);
  });
});

describe('addAllowedVisitRule', () => {
  it('gives the user role read on allowed_visit', async () => {
    const { api, named } = fakeApi();
    await addAllowedVisitRule(api);
    expect(named('conditionSetRules.create')[0]?.arg).toEqual({
      user_set: 'user',
      resource_set: 'allowed_visit',
      permission: 'visit:read',
      is_role: true,
    });
  });
});
