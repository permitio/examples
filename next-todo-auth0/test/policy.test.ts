import type { Permit } from 'permitio';
import { describe, expect, it } from 'vitest';
import { applyPolicy, ROLES, TASK_RESOURCE } from '#scripts/policy';
import { permitApiError, permitFake } from '#test/permit-fake';

const permit = permitFake as unknown as Permit;

function collect() {
  const lines: string[] = [];
  return { lines, log: (line: string) => lines.push(line) };
}

describe('the policy', () => {
  it('has one task action per HTTP method of the API', () => {
    expect(Object.keys(TASK_RESOURCE.actions)).toEqual(['get', 'post', 'put', 'patch', 'delete']);
  });

  it('gives admin every action, manager all but delete, and viewer only get', () => {
    const permissions = Object.fromEntries(ROLES.map((role) => [role.key, role.permissions]));
    expect(permissions).toEqual({
      admin: ['task:get', 'task:post', 'task:put', 'task:patch', 'task:delete'],
      manager: ['task:get', 'task:post', 'task:put', 'task:patch'],
      viewer: ['task:get'],
    });
  });
});

describe('applyPolicy', () => {
  it('creates the resource first, then the roles', async () => {
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    expect(permitFake.api.resources.create).toHaveBeenCalledWith(TASK_RESOURCE);
    expect(permitFake.api.roles.create.mock.calls.map(([role]) => role)).toEqual(ROLES);
    expect(lines).toEqual([
      '  created resource task',
      '  created role admin',
      '  created role manager',
      '  created role viewer',
    ]);
  });

  it('updates what already exists, so a second run sets the same policy', async () => {
    permitFake.api.resources.create.mockRejectedValueOnce(permitApiError(409));
    permitFake.api.roles.create.mockRejectedValue(permitApiError(409));
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    expect(permitFake.api.resources.update).toHaveBeenCalledWith('task', {
      name: 'Task',
      actions: TASK_RESOURCE.actions,
      description: TASK_RESOURCE.description,
    });
    expect(permitFake.api.roles.update).toHaveBeenCalledWith('manager', {
      name: 'Manager',
      permissions: ['task:get', 'task:post', 'task:put', 'task:patch'],
    });
    expect(lines.every((line) => line.startsWith('  updated '))).toBe(true);
  });

  it('stops with the object and Permit message on any other error', async () => {
    permitFake.api.resources.create.mockRejectedValueOnce(permitApiError(401, 'invalid API key'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow(
      'resource task: invalid API key',
    );
    expect(permitFake.api.roles.create).not.toHaveBeenCalled();
  });

  it('stops when an update after a 409 fails', async () => {
    permitFake.api.resources.create.mockRejectedValueOnce(permitApiError(409));
    permitFake.api.resources.update.mockRejectedValueOnce(permitApiError(422, 'bad action'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow('resource task: bad action');
  });
});
