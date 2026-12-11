import type { Permit } from 'permitio';
import { describe, expect, it } from 'vitest';
import { permitApiError, permitFake } from '#test/permit-fake';
import { ROLES_CLAIM } from '@/lib/config';
import { rolesOf, syncUserToPermit } from '@/lib/sync';

const permit = permitFake as unknown as Permit;
const bob = { sub: 'auth0|bob', name: 'Bob', email: 'bob@example.com' };

describe('syncUserToPermit', () => {
  it('creates a new user with the Auth0 ID as key and assigns each Auth0 role', async () => {
    const result = await syncUserToPermit(permit, { ...bob, [ROLES_CLAIM]: ['manager', 'viewer'] });
    expect(result).toEqual({ status: 'created', roles: ['manager', 'viewer'] });
    expect(permitFake.api.users.get).toHaveBeenCalledWith('auth0|bob');
    expect(permitFake.api.users.sync).toHaveBeenCalledWith({
      key: 'auth0|bob',
      email: 'bob@example.com',
      first_name: 'Bob',
    });
    expect(permitFake.api.users.assignRole.mock.calls).toEqual([
      [{ user: 'auth0|bob', role: 'manager', tenant: 'default' }],
      [{ user: 'auth0|bob', role: 'viewer', tenant: 'default' }],
    ]);
  });

  it('leaves a user who already exists in Permit alone', async () => {
    permitFake.api.users.get.mockResolvedValueOnce({ key: 'auth0|bob' });
    const result = await syncUserToPermit(permit, { ...bob, [ROLES_CLAIM]: ['admin'] });
    expect(result).toEqual({ status: 'exists' });
    expect(permitFake.api.users.sync).not.toHaveBeenCalled();
    expect(permitFake.api.users.assignRole).not.toHaveBeenCalled();
  });

  it('creates a user with no roles when the roles claim is missing', async () => {
    const result = await syncUserToPermit(permit, { sub: 'auth0|carol' });
    expect(result).toEqual({ status: 'created', roles: [] });
    expect(permitFake.api.users.sync).toHaveBeenCalledWith({ key: 'auth0|carol' });
    expect(permitFake.api.users.assignRole).not.toHaveBeenCalled();
  });

  it('rethrows a Permit error that is not a 404, before writing anything', async () => {
    permitFake.api.users.get.mockRejectedValueOnce(permitApiError(401, 'bad key'));
    await expect(syncUserToPermit(permit, bob)).rejects.toThrow('bad key');
    expect(permitFake.api.users.sync).not.toHaveBeenCalled();
  });

  it('stops at the first role Permit refuses', async () => {
    permitFake.api.users.assignRole.mockRejectedValueOnce(permitApiError(404, 'no role Admin'));
    await expect(
      syncUserToPermit(permit, { ...bob, [ROLES_CLAIM]: ['Admin', 'viewer'] }),
    ).rejects.toThrow('no role Admin');
    expect(permitFake.api.users.assignRole).toHaveBeenCalledTimes(1);
  });
});

describe('rolesOf', () => {
  it.each([
    ['a list of role keys', ['admin', 'viewer'], ['admin', 'viewer']],
    ['no claim', undefined, []],
    ['a string instead of a list', 'admin', []],
    ['a list with other values', ['admin', 7, null], ['admin']],
  ])('reads %s', (_case, claim, expected) => {
    expect(rolesOf({ sub: 'u', [ROLES_CLAIM]: claim })).toEqual(expected);
  });
});
