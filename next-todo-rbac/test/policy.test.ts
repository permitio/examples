import type { Permit } from 'permitio';
import { describe, expect, it } from 'vitest';
import { decide } from '#e2e/mock-permit';
import {
  applyPolicy,
  CONDITION_SET_RULES,
  CONDITION_SETS,
  DEMO_USERS,
  PAID_ATTRIBUTE,
  ROLES,
  TASK_RESOURCE,
} from '#scripts/policy';
import { permitApiError, permitFake } from '#test/permit-fake';

const permit = permitFake as unknown as Permit;

function collect() {
  const lines: string[] = [];
  return { lines, log: (line: string) => lines.push(line) };
}

describe('the policy', () => {
  it('has one Task action per HTTP method of the API', () => {
    expect(TASK_RESOURCE.key).toBe('Task');
    expect(Object.keys(TASK_RESOURCE.actions)).toEqual(['get', 'post', 'put', 'patch', 'delete']);
  });

  // The table of the Cypress post, one row per role: create, update, mark, delete, read.
  it.each([
    ['admin@permit-todo.app', { post: true, put: true, patch: true, delete: true, get: true }],
    ['editor@permit-todo.app', { post: true, put: false, patch: false, delete: false, get: true }],
    [
      'moderator@permit-todo.app',
      { post: false, put: true, patch: false, delete: false, get: true },
    ],
    ['viewer@permit-todo.app', { post: false, put: false, patch: true, delete: false, get: true }],
  ])('gives %s the actions of the post', (key, expected) => {
    const decisions = Object.fromEntries(
      Object.keys(expected).map((action) => [
        action,
        decide({ user: { key }, action, resource: { type: 'Task' } }),
      ]),
    );
    expect(decisions).toEqual(expected);
  });

  it('denies an unknown user, another resource and another tenant', () => {
    expect(decide({ user: { key: 'nobody' }, action: 'get', resource: { type: 'Task' } })).toBe(
      false,
    );
    const admin = { key: 'admin@permit-todo.app' };
    expect(decide({ user: admin, action: 'get', resource: { type: 'task' } })).toBe(false);
    expect(decide({ user: admin, action: 'get', resource: { type: 'Task', tenant: 'x' } })).toBe(
      false,
    );
  });

  it('has one unpaid demo user per role, and two paid editors', () => {
    const unpaid = DEMO_USERS.filter((user) => !user.paid);
    expect(unpaid.map((user) => user.role).toSorted()).toEqual(
      ROLES.map((role) => role.key).toSorted(),
    );
    expect(DEMO_USERS.filter((user) => user.paid).map((user) => user.role)).toEqual([
      'editor',
      'editor',
    ]);
  });
});

describe('the ABAC rule', () => {
  const penny = { key: 'penny@permit-todo.app' };
  const own = { type: 'Task', attributes: { owner: penny.key } };
  const percys = { type: 'Task', attributes: { owner: 'percy@permit-todo.app' } };

  it.each(['put', 'patch', 'delete'])('lets a paid user %s a task they own', (action) => {
    expect(decide({ user: penny, action, resource: own })).toBe(true);
  });

  it.each(['put', 'patch', 'delete'])("denies a paid user %s on another's task", (action) => {
    expect(decide({ user: penny, action, resource: percys })).toBe(false);
  });

  it("keeps an unpaid editor off their own task's edits", () => {
    const donkey = { key: 'editor@permit-todo.app' };
    const resource = { type: 'Task', attributes: { owner: donkey.key } };
    expect(decide({ user: donkey, action: 'put', resource })).toBe(false);
    expect(decide({ user: donkey, action: 'post', resource })).toBe(true);
  });

  it('matches the paid users to the tasks they own', () => {
    expect(CONDITION_SETS.map((set) => [set.key, set.conditions])).toEqual([
      ['paid_users', { allOf: [{ allOf: [{ 'user.paid': { equals: true } }] }] }],
      [
        'own_tasks',
        { allOf: [{ allOf: [{ 'resource.owner': { equals: { ref: 'user.key' } } }] }] },
      ],
    ]);
    expect(CONDITION_SET_RULES.map((rule) => rule.permission)).toEqual([
      'Task:put',
      'Task:patch',
      'Task:delete',
    ]);
  });
});

describe('applyPolicy', () => {
  it('creates the attribute, the resource, the roles, the ABAC rule, then the users', async () => {
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    expect(permitFake.api.resourceAttributes.create).toHaveBeenCalledWith('__user', PAID_ATTRIBUTE);
    expect(permitFake.api.resources.create).toHaveBeenCalledWith(TASK_RESOURCE);
    expect(permitFake.api.conditionSets.create.mock.calls.map(([set]) => set)).toEqual(
      CONDITION_SETS,
    );
    expect(permitFake.api.conditionSetRules.create.mock.calls.map(([rule]) => rule)).toEqual(
      CONDITION_SET_RULES,
    );
    expect(permitFake.api.roles.create.mock.calls.map(([role]) => role)).toEqual(ROLES);
    expect(permitFake.api.users.sync).toHaveBeenCalledWith({
      key: 'viewer@permit-todo.app',
      email: 'viewer@permit-todo.app',
      first_name: 'Equal',
      last_name: 'Viewer',
      attributes: { paid: false },
    });
    expect(permitFake.api.users.sync).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'penny@permit-todo.app', attributes: { paid: true } }),
    );
    expect(permitFake.api.users.assignRole).toHaveBeenCalledWith({
      user: 'viewer@permit-todo.app',
      role: 'user',
      tenant: 'default',
    });
    expect(lines).toEqual([
      '  created user attribute paid',
      '  created resource Task',
      '  created role admin',
      '  created role editor',
      '  created role moderator',
      '  created role user',
      '  created condition set paid_users',
      '  created condition set own_tasks',
      '  created rule paid_users may Task:put on own_tasks',
      '  created rule paid_users may Task:patch on own_tasks',
      '  created rule paid_users may Task:delete on own_tasks',
      '  synced user admin@permit-todo.app (admin)',
      '  synced user editor@permit-todo.app (editor)',
      '  synced user moderator@permit-todo.app (moderator)',
      '  synced user viewer@permit-todo.app (user)',
      '  synced user penny@permit-todo.app (editor)',
      '  synced user percy@permit-todo.app (editor)',
    ]);
  });

  it('updates what already exists, so a second run sets the same policy', async () => {
    permitFake.api.resourceAttributes.create.mockRejectedValueOnce(permitApiError(409));
    permitFake.api.resources.create.mockRejectedValueOnce(permitApiError(409));
    permitFake.api.roles.create.mockRejectedValue(permitApiError(409));
    permitFake.api.conditionSets.create.mockRejectedValue(permitApiError(409));
    permitFake.api.conditionSetRules.create.mockRejectedValue(permitApiError(409));
    permitFake.api.users.assignRole.mockRejectedValue(permitApiError(409));
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    expect(permitFake.api.resourceAttributes.update).toHaveBeenCalledWith('__user', 'paid', {
      type: 'bool',
      description: PAID_ATTRIBUTE.description,
    });
    expect(permitFake.api.resources.update).toHaveBeenCalledWith('Task', {
      name: 'Task',
      actions: TASK_RESOURCE.actions,
      attributes: TASK_RESOURCE.attributes,
      description: TASK_RESOURCE.description,
    });
    expect(permitFake.api.conditionSets.update).toHaveBeenCalledWith('own_tasks', {
      name: 'Own tasks',
      conditions: CONDITION_SETS[1]?.conditions,
    });
    expect(permitFake.api.roles.update).toHaveBeenCalledWith('moderator', {
      name: 'Moderator',
      permissions: ['Task:get', 'Task:put'],
    });
    expect(lines.filter((line) => line.startsWith('  updated '))).toHaveLength(8);
    expect(lines.filter((line) => line.startsWith('  synced '))).toHaveLength(6);
    expect(lines.filter((line) => line.startsWith('  kept rule '))).toHaveLength(3);
  });

  it('stops with the object and Permit message on any other error', async () => {
    permitFake.api.resources.create.mockRejectedValueOnce(permitApiError(401, 'invalid API key'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow(
      'resource Task: invalid API key',
    );
    expect(permitFake.api.roles.create).not.toHaveBeenCalled();
  });

  it('stops when an ABAC rule cannot be written', async () => {
    permitFake.api.conditionSetRules.create.mockRejectedValueOnce(
      permitApiError(422, 'no such resource set'),
    );
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow(
      'rule paid_users may Task:put on own_tasks: no such resource set',
    );
    expect(permitFake.api.users.sync).not.toHaveBeenCalled();
  });

  it('stops when an update after a 409 fails', async () => {
    permitFake.api.resources.create.mockRejectedValueOnce(permitApiError(409));
    permitFake.api.resources.update.mockRejectedValueOnce(permitApiError(422, 'bad action'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow('resource Task: bad action');
  });

  it('stops when a user sync or a role assignment fails', async () => {
    permitFake.api.users.sync.mockRejectedValueOnce(permitApiError(422, 'bad email'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow(
      'user admin@permit-todo.app (admin): bad email',
    );
    permitFake.api.users.assignRole.mockRejectedValueOnce(permitApiError(404, 'no such role'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow(
      'user admin@permit-todo.app (admin): no such role',
    );
  });
});
