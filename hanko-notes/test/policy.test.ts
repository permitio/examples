import type { Permit } from 'permitio';
import { describe, expect, it } from 'vitest';
import { applyPolicy, OWNED_NOTES_RULES, ROLES } from '#scripts/policy';
import { permitApiError, permitFake } from '#test/permit-fake';

const permit = permitFake as unknown as Permit;

async function run(): Promise<string[]> {
  const lines: string[] = [];
  await applyPolicy(permit, (line) => lines.push(line));
  return lines;
}

describe('applyPolicy', () => {
  it('creates the tenant, the notes resource, the roles, the resource set and its rules', async () => {
    const lines = await run();
    expect(permitFake.api.tenants.create).toHaveBeenCalledWith({
      key: 'default',
      name: 'Default Tenant',
    });
    expect(permitFake.api.resources.create).toHaveBeenCalledWith({
      key: 'notes',
      name: 'Notes',
      actions: { get: {}, post: {}, put: {}, delete: {} },
      attributes: {
        owner: { type: 'string', description: 'The Hanko user ID of the user who wrote the note.' },
      },
    });
    expect(permitFake.api.roles.create).toHaveBeenCalledWith({
      key: 'admin',
      name: 'Admin',
      permissions: ['notes:get', 'notes:post', 'notes:put', 'notes:delete'],
    });
    expect(permitFake.api.roles.create).toHaveBeenCalledWith({
      key: 'user',
      name: 'User',
      permissions: ['notes:get', 'notes:post'],
    });
    expect(permitFake.api.conditionSets.create).toHaveBeenCalledWith({
      key: 'owned_notes',
      name: 'Owned Notes',
      type: 'resourceset',
      resource_id: 'notes',
      conditions: { allOf: [{ allOf: [{ 'resource.owner': { equals: { ref: 'user.key' } } }] }] },
    });
    expect(permitFake.api.conditionSetRules.create).toHaveBeenCalledWith({
      user_set: '__autogen_user',
      permission: 'notes:put',
      resource_set: 'owned_notes',
    });
    expect(permitFake.api.conditionSetRules.create).toHaveBeenCalledWith({
      user_set: '__autogen_user',
      permission: 'notes:delete',
      resource_set: 'owned_notes',
    });
    const total = 2 + ROLES.length + 1 + OWNED_NOTES_RULES.length;
    expect(lines.filter((line) => line.includes('created'))).toHaveLength(total);
  });

  it('creates the resource before the roles and the resource set before its rules', async () => {
    await run();
    const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder;
    expect(Math.max(...order(permitFake.api.resources.create))).toBeLessThan(
      Math.min(...order(permitFake.api.roles.create)),
    );
    expect(Math.max(...order(permitFake.api.conditionSets.create))).toBeLessThan(
      Math.min(...order(permitFake.api.conditionSetRules.create)),
    );
  });

  it('updates what exists on a second run, so it is safe to re-run', async () => {
    const conflict = async (): Promise<unknown> => {
      throw permitApiError(409);
    };
    permitFake.api.tenants.create.mockImplementation(conflict);
    permitFake.api.resources.create.mockImplementation(conflict);
    permitFake.api.roles.create.mockImplementation(conflict);
    permitFake.api.conditionSets.create.mockImplementation(conflict);
    permitFake.api.conditionSetRules.create.mockImplementation(conflict);
    const lines = await run();
    expect(permitFake.api.resources.update).toHaveBeenCalledWith(
      'notes',
      expect.objectContaining({
        actions: { get: {}, post: {}, put: {}, delete: {} },
      }),
    );
    expect(permitFake.api.roles.update).toHaveBeenCalledWith('user', {
      name: 'User',
      permissions: ['notes:get', 'notes:post'],
    });
    expect(permitFake.api.conditionSets.update).toHaveBeenCalledWith('owned_notes', {
      name: 'Owned Notes',
      conditions: { allOf: [{ allOf: [{ 'resource.owner': { equals: { ref: 'user.key' } } }] }] },
    });
    expect(lines).toContain('  exists  tenant default');
    expect(lines).toContain('  exists  rule __autogen_user notes:put on owned_notes');
    expect(lines.some((line) => line.includes('created'))).toBe(false);
  });

  it("stops with the object's label and Permit's message on another error", async () => {
    permitFake.api.roles.create.mockRejectedValue(permitApiError(422, 'Invalid permission'));
    await expect(run()).rejects.toThrow('role admin: Invalid permission');
    expect(permitFake.api.conditionSets.create).not.toHaveBeenCalled();
  });
});
