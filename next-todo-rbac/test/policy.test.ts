import type { Permit } from 'permitio';
import { describe, expect, it } from 'vitest';
import { decide } from '#e2e/mock-permit';
import { applyPolicy, DEMO_USERS, ROLES, TASK_RESOURCE } from '#scripts/policy';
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

  it('has one demo user per role', () => {
    expect(DEMO_USERS.map((user) => user.role).toSorted()).toEqual(
      ROLES.map((role) => role.key).toSorted(),
    );
  });
});

describe('applyPolicy', () => {
  it('creates the resource, then the roles, then the users with their roles', async () => {
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    expect(permitFake.api.resources.create).toHaveBeenCalledWith(TASK_RESOURCE);
    expect(permitFake.api.roles.create.mock.calls.map(([role]) => role)).toEqual(ROLES);
    expect(permitFake.api.users.sync).toHaveBeenCalledWith({
      key: 'viewer@permit-todo.app',
      email: 'viewer@permit-todo.app',
      first_name: 'Equal',
      last_name: 'Viewer',
    });
    expect(permitFake.api.users.assignRole).toHaveBeenCalledWith({
      user: 'viewer@permit-todo.app',
      role: 'user',
      tenant: 'default',
    });
    expect(lines).toEqual([
      '  created resource Task',
      '  created role admin',
      '  created role editor',
      '  created role moderator',
      '  created role user',
      '  synced user admin@permit-todo.app (admin)',
      '  synced user editor@permit-todo.app (editor)',
      '  synced user moderator@permit-todo.app (moderator)',
      '  synced user viewer@permit-todo.app (user)',
    ]);
  });

  it('updates what already exists, so a second run sets the same policy', async () => {
    permitFake.api.resources.create.mockRejectedValueOnce(permitApiError(409));
    permitFake.api.roles.create.mockRejectedValue(permitApiError(409));
    permitFake.api.users.assignRole.mockRejectedValue(permitApiError(409));
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    expect(permitFake.api.resources.update).toHaveBeenCalledWith('Task', {
      name: 'Task',
      actions: TASK_RESOURCE.actions,
      description: TASK_RESOURCE.description,
    });
    expect(permitFake.api.roles.update).toHaveBeenCalledWith('moderator', {
      name: 'Moderator',
      permissions: ['Task:get', 'Task:put'],
    });
    expect(lines.filter((line) => line.startsWith('  updated '))).toHaveLength(5);
    expect(lines.filter((line) => line.startsWith('  synced '))).toHaveLength(4);
  });

  it('stops with the object and Permit message on any other error', async () => {
    permitFake.api.resources.create.mockRejectedValueOnce(permitApiError(401, 'invalid API key'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow(
      'resource Task: invalid API key',
    );
    expect(permitFake.api.roles.create).not.toHaveBeenCalled();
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
