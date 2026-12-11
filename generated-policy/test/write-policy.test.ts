import type { ConditionSetRuleCreate } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import { RESOURCE_SETS, ROLES, RULES, USER_ATTRIBUTES, USER_SETS, USERS } from '#src/model';
import { conditionSetPayload, type PolicyApi, rulePayloads, writePolicy } from '#src/write-policy';

describe('conditionSetPayload', () => {
  it('sends a user set without a resource', () => {
    expect(conditionSetPayload(USER_SETS[1])).toEqual({
      key: 'senior_staff',
      name: 'Senior staff',
      description: 'Users at level 3 or above',
      type: 'userset',
      conditions: { allOf: [{ allOf: [{ 'user.level': { 'greater-than-equals': 3 } }] }] },
    });
  });

  it('ties a resource set to the document resource', () => {
    expect(conditionSetPayload(RESOURCE_SETS[1])).toEqual({
      key: 'high_value_documents',
      name: 'High-value documents',
      description: 'Documents about more than 10,000 dollars',
      type: 'resourceset',
      resource_id: 'document',
      conditions: { allOf: [{ allOf: [{ 'resource.amount': { 'greater-than': 10_000 } }] }] },
    });
  });
});

describe('rulePayloads', () => {
  it('turns each rule into a user set, a document permission and a resource set', () => {
    expect(rulePayloads()).toEqual([
      { user_set: 'finance_team', permission: 'document:update', resource_set: 'draft_documents' },
      {
        user_set: 'finance_team',
        permission: 'document:read',
        resource_set: 'high_value_documents',
      },
      {
        user_set: 'senior_staff',
        permission: 'document:approve',
        resource_set: 'high_value_documents',
      },
    ]);
  });
});

interface Existing {
  resources?: string[];
  attributes?: string[];
  roles?: string[];
  sets?: string[];
  rules?: ConditionSetRuleCreate[];
  users?: string[];
  /** Each user's roles in the default tenant. */
  assigned?: Record<string, string[]>;
}

/**
 * A Permit API that holds what `existing` lists and records every write. Like the API, it lists the
 * rules of the user set it is asked about.
 */
function fakeApi(existing: Existing = {}) {
  const keys = (list: string[] = []) => list.map((key) => ({ key }));
  const rules = existing.rules ?? [];
  const api = {
    resources: {
      list: vi.fn(async () => keys(existing.resources)),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
    resourceAttributes: {
      list: vi.fn(async () => keys(existing.attributes)),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
    roles: {
      list: vi.fn(async () => keys(existing.roles)),
      create: vi.fn(async (_role: { key: string }) => ({})),
      update: vi.fn(async () => ({})),
    },
    conditionSets: {
      list: vi.fn(async () => keys(existing.sets)),
      create: vi.fn(async (_set: { key: string }) => ({})),
      update: vi.fn(async () => ({})),
    },
    conditionSetRules: {
      list: vi.fn(async (filter: { userSetKey: string }) =>
        rules.filter((r) => r.user_set === filter.userSetKey),
      ),
      create: vi.fn(async (_rule: ConditionSetRuleCreate) => ({})),
      delete: vi.fn(async (_rule: ConditionSetRuleCreate) => {}),
    },
    users: {
      sync: vi.fn(async (user: { key: string }) => ({
        user,
        created: !(existing.users ?? []).includes(user.key),
      })),
      getAssignedRoles: vi.fn(async ({ user }: { user: string; tenant: string }) =>
        (existing.assigned?.[user] ?? []).map((role) => ({ user, role, tenant: 'default' })),
      ),
      assignRole: vi.fn(async (_assignment: object) => ({})),
      unassignRole: vi.fn(async (_assignment: object) => {}),
    },
  };
  return { api, policyApi: api as unknown as PolicyApi };
}

const ALL_SETS = [...USER_SETS, ...RESOURCE_SETS].map((s) => s.key);
const ASSIGNED = Object.fromEntries(USERS.map((u) => [u.key, [u.role]]));

/** Everything the policy defines, as it is in Permit after a first run. */
const COMPLETE: Existing = {
  resources: ['document'],
  attributes: USER_ATTRIBUTES.map((a) => a.key),
  roles: ROLES.map((r) => r.key),
  sets: ALL_SETS,
  rules: rulePayloads(),
  users: USERS.map((u) => u.key),
  assigned: ASSIGNED,
};

describe('writePolicy', () => {
  it('creates everything in an empty environment', async () => {
    const { api, policyApi } = fakeApi();
    const log = vi.fn();
    await writePolicy(policyApi, log);

    expect(api.resources.create).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'document',
        actions: { read: {}, update: {}, approve: {}, delete: {} },
      }),
    );
    expect(api.resourceAttributes.list).toHaveBeenCalledWith({ resourceKey: '__user' });
    expect(api.resourceAttributes.create).toHaveBeenCalledWith('__user', {
      key: 'level',
      type: 'number',
      description: expect.any(String),
    });
    expect(api.roles.create).toHaveBeenCalledWith({
      key: 'editor',
      name: 'Editor',
      description: 'Reads and edits documents',
      permissions: ['document:read', 'document:update'],
    });
    expect(api.conditionSets.create.mock.calls.map(([s]) => s.key)).toEqual(ALL_SETS);
    expect(api.conditionSetRules.create).toHaveBeenCalledTimes(RULES.length);
    expect(api.users.sync).toHaveBeenCalledWith({
      key: 'bob@example.com',
      email: 'bob@example.com',
      attributes: { department: 'engineering', level: 4 },
    });
    expect(api.users.assignRole.mock.calls.map(([a]) => a)).toEqual(
      USERS.map((u) => ({ user: u.key, role: u.role, tenant: 'default' })),
    );
    for (const update of [api.resources.update, api.roles.update, api.conditionSets.update])
      expect(update).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('created resource set draft_documents');
    expect(log).toHaveBeenCalledWith(
      'granted senior_staff may document:approve on high_value_documents',
    );
    expect(log).toHaveBeenLastCalledWith('assigned admin to carol@example.com');
  });

  it('updates what exists and sends no rule or role again, so a second run changes nothing', async () => {
    const { api, policyApi } = fakeApi(COMPLETE);
    const log = vi.fn();
    await writePolicy(policyApi, log);

    for (const create of [
      api.resources.create,
      api.resourceAttributes.create,
      api.roles.create,
      api.conditionSets.create,
      api.conditionSetRules.create,
    ])
      expect(create).not.toHaveBeenCalled();
    expect(api.resources.update).toHaveBeenCalledWith('document', {
      name: 'Document',
      description: expect.any(String),
      actions: { read: {}, update: {}, approve: {}, delete: {} },
      attributes: expect.any(Object),
    });
    expect(api.roles.update).toHaveBeenCalledWith('viewer', {
      name: 'Viewer',
      description: 'Reads documents',
      permissions: ['document:read'],
    });
    expect(api.conditionSets.update).toHaveBeenCalledWith('finance_team', {
      name: 'Finance team',
      description: 'Users in the finance department',
      conditions: { allOf: [{ allOf: [{ 'user.department': { equals: 'finance' } }] }] },
    });
    expect(api.conditionSetRules.delete).not.toHaveBeenCalled();
    expect(api.users.assignRole).not.toHaveBeenCalled();
    expect(api.users.unassignRole).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      'already granted finance_team may document:update on draft_documents',
    );
    expect(log).toHaveBeenLastCalledWith('carol@example.com has role admin');
  });

  it('revokes rules between its own sets that RULES no longer lists, and no other', async () => {
    const dropped = {
      user_set: 'senior_staff',
      permission: 'document:delete',
      resource_set: 'draft_documents',
    };
    // Rules that involve a set this policy does not define belong to someone else.
    const foreign = {
      user_set: 'finance_team',
      permission: 'document:read',
      resource_set: 'archived_documents',
    };
    const { api, policyApi } = fakeApi({
      ...COMPLETE,
      rules: [...rulePayloads(), dropped, foreign],
    });
    const log = vi.fn();
    await writePolicy(policyApi, log);

    expect(api.conditionSetRules.delete.mock.calls.map(([r]) => r)).toEqual([dropped]);
    expect(log).toHaveBeenCalledWith('revoked senior_staff may document:delete on draft_documents');
  });

  it('gives each demo user exactly its role, removing any other', async () => {
    const { api, policyApi } = fakeApi({
      ...COMPLETE,
      assigned: { ...ASSIGNED, 'alice@example.com': ['admin'] },
    });
    await writePolicy(policyApi, vi.fn());

    expect(api.users.unassignRole).toHaveBeenCalledExactlyOnceWith({
      user: 'alice@example.com',
      role: 'admin',
      tenant: 'default',
    });
    expect(api.users.assignRole).toHaveBeenCalledExactlyOnceWith({
      user: 'alice@example.com',
      role: 'viewer',
      tenant: 'default',
    });
  });

  it('names the step and the API error when a write fails', async () => {
    const { api, policyApi } = fakeApi();
    const error = Object.assign(new Error('Request failed'), {
      response: { status: 422, data: { detail: 'bad conditions' } },
    });
    api.conditionSets.create.mockRejectedValueOnce(error);
    await expect(writePolicy(policyApi, vi.fn())).rejects.toThrow(
      'create user set finance_team: Request failed (HTTP 422) {"detail":"bad conditions"}',
    );
    expect(api.conditionSetRules.create).not.toHaveBeenCalled();
  });
});
