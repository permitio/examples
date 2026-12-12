import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeClient } from '@/test/fake-permit';

vi.mock('permitio', async (original) => ({
  ...(await original<typeof import('permitio')>()),
  Permit: (await import('@/test/fake-permit')).FakePermit,
}));

const { syncOidcUser } = await import('@/lib/oidc-user');
const { users } = fakeClient.api;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('syncOidcUser', () => {
  it('creates the user from the claims and gives a user with no role the viewer role', async () => {
    users.getAssignedRoles.mockResolvedValue([]);
    const synced = await syncOidcUser({
      sub: 'auth0|123',
      email: 'dana@example.com',
      given_name: 'Dana',
      family_name: 'Scully',
    });
    expect(synced).toEqual({ key: 'auth0|123', roles: ['viewer'] });
    expect(users.sync).toHaveBeenCalledWith({
      key: 'auth0|123',
      email: 'dana@example.com',
      first_name: 'Dana',
      last_name: 'Scully',
    });
    expect(users.getAssignedRoles).toHaveBeenCalledWith({ user: 'auth0|123', tenant: 'default' });
    expect(users.assignRole).toHaveBeenCalledWith({
      user: 'auth0|123',
      role: 'viewer',
      tenant: 'default',
    });
  });

  it('keeps the role a user already has, such as one an admin gave', async () => {
    users.getAssignedRoles.mockResolvedValue([{ role: 'editor' }]);
    expect(await syncOidcUser({ sub: 'u1' })).toEqual({ key: 'u1', roles: ['editor'] });
    expect(users.assignRole).not.toHaveBeenCalled();
  });

  it('splits `name` when the token has no given or family name, and leaves out what is missing', async () => {
    users.getAssignedRoles.mockResolvedValue([{ role: 'viewer' }]);
    await syncOidcUser({ sub: 'u1', name: 'Dana Katherine Scully' });
    expect(users.sync).toHaveBeenLastCalledWith({
      key: 'u1',
      first_name: 'Dana',
      last_name: 'Katherine Scully',
    });
    await syncOidcUser({ sub: 'u2' });
    expect(users.sync).toHaveBeenLastCalledWith({ key: 'u2' });
  });

  it('fails when Permit refuses the user', async () => {
    users.sync.mockRejectedValue(new Error('HTTP 422'));
    await expect(syncOidcUser({ sub: 'u1' })).rejects.toThrow('HTTP 422');
    expect(users.assignRole).not.toHaveBeenCalled();
  });
});
