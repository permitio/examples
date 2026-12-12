import { describe, expect, it, vi } from 'vitest';
import { applyPolicy, applyUser, BLOG_RESOURCE, ROLES } from '#scripts/policy';
import { apiError, fakePermit } from '#test/permit-fake';

const USER = { key: 'blog-user', email: 'blog-user@example.com' };

describe('the policy', () => {
  it("is the blog post's: Admin reads, updates and deletes; Employee only reads", () => {
    expect(BLOG_RESOURCE.key).toBe('Blog');
    expect(Object.keys(BLOG_RESOURCE.actions)).toEqual(['read', 'update', 'delete']);
    expect(ROLES.map((role) => [role.key, role.permissions])).toEqual([
      ['admin', ['Blog:read', 'Blog:update', 'Blog:delete']],
      ['employee', ['Blog:read']],
    ]);
  });
});

describe('applyPolicy', () => {
  it('creates the resource, the roles and the tenant', async () => {
    const { fake, permit } = fakePermit();
    const log = vi.fn();
    await applyPolicy(permit, log);
    expect(fake.api.resources.create).toHaveBeenCalledWith(BLOG_RESOURCE);
    expect(fake.api.roles.create).toHaveBeenCalledTimes(2);
    expect(fake.api.tenants.create).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'blog-tenant' }),
    );
    expect(fake.api.resources.update).not.toHaveBeenCalled();
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      '  created resource Blog',
      '  created role admin',
      '  created role employee',
      '  created tenant blog-tenant',
    ]);
  });

  it('updates what exists (409), so it is safe to re-run', async () => {
    const { fake, permit } = fakePermit();
    fake.api.resources.create.mockRejectedValueOnce(apiError(409, 'exists'));
    fake.api.roles.create.mockRejectedValue(apiError(409, 'exists'));
    fake.api.tenants.create.mockRejectedValueOnce(apiError(409, 'exists'));
    await applyPolicy(permit, () => undefined);
    expect(fake.api.resources.update).toHaveBeenCalledWith('Blog', {
      name: 'Blog',
      description: BLOG_RESOURCE.description,
      actions: BLOG_RESOURCE.actions,
    });
    expect(fake.api.roles.update).toHaveBeenCalledWith('employee', {
      name: 'Employee',
      description: 'Reads blogs.',
      permissions: ['Blog:read'],
    });
    expect(fake.api.tenants.update).toHaveBeenCalledWith('blog-tenant', {
      name: 'Blog tenant',
      description: 'The tenant of the Astro example.',
    });
  });

  it("stops with the object and Permit's message on any other error", async () => {
    const { fake, permit } = fakePermit();
    fake.api.roles.create.mockRejectedValueOnce(apiError(422, 'unknown action Blog:read'));
    await expect(applyPolicy(permit, () => undefined)).rejects.toThrow(
      'role admin: unknown action Blog:read',
    );
    expect(fake.api.tenants.create).not.toHaveBeenCalled();
  });

  it('stops when an update after a 409 fails', async () => {
    const { fake, permit } = fakePermit();
    fake.api.resources.create.mockRejectedValueOnce(apiError(409, 'exists'));
    fake.api.resources.update.mockRejectedValueOnce(apiError(403, 'read-only key'));
    await expect(applyPolicy(permit, () => undefined)).rejects.toThrow(
      'resource Blog: read-only key',
    );
  });
});

describe('applyUser', () => {
  it('syncs the user and makes a new one an employee in blog-tenant', async () => {
    const { fake, permit } = fakePermit();
    await applyUser(permit, USER, () => undefined);
    expect(fake.api.users.sync).toHaveBeenCalledWith({
      key: 'blog-user',
      email: 'blog-user@example.com',
    });
    expect(fake.api.users.assignRole).toHaveBeenCalledWith({
      user: 'blog-user',
      role: 'employee',
      tenant: 'blog-tenant',
    });
  });

  it('keeps a role given in Permit since', async () => {
    const { fake, permit } = fakePermit();
    fake.api.users.getAssignedRoles.mockResolvedValueOnce([{ role: 'admin' }]);
    const log = vi.fn();
    await applyUser(permit, USER, log);
    expect(fake.api.users.assignRole).not.toHaveBeenCalled();
    expect(log).toHaveBeenLastCalledWith('  kept the roles of blog-user in blog-tenant: admin');
  });

  it("stops with the user and Permit's message on an error", async () => {
    const { fake, permit } = fakePermit();
    fake.api.users.sync.mockRejectedValueOnce(apiError(401, 'invalid API key'));
    await expect(applyUser(permit, USER, () => undefined)).rejects.toThrow(
      'user blog-user: invalid API key',
    );
  });
});
