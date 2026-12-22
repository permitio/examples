import type { ResourceRead, RoleRead, TenantRead } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import { describeError } from '#src/lib/errors';
import { instanceRoleAllows, roleAllows } from '#src/policy';
import { type PolicyApi, writePolicy } from '#src/write-policy';

type ResourceRoleRead = Awaited<ReturnType<PolicyApi['resourceRoles']['create']>>;

function fakeApi(
  existing: {
    resources?: string[];
    resourceRoles?: string[];
    roles?: string[];
    tenants?: string[];
  } = {},
) {
  return {
    resources: {
      list: vi.fn(async () => (existing.resources ?? []).map((key) => ({ key }) as ResourceRead)),
      create: vi.fn<PolicyApi['resources']['create']>(async () => ({}) as ResourceRead),
      update: vi.fn<PolicyApi['resources']['update']>(async () => ({}) as ResourceRead),
    },
    resourceRoles: {
      list: vi.fn<PolicyApi['resourceRoles']['list']>(async () =>
        (existing.resourceRoles ?? []).map((key) => ({ key }) as ResourceRoleRead),
      ),
      create: vi.fn<PolicyApi['resourceRoles']['create']>(async () => ({}) as ResourceRoleRead),
      update: vi.fn<PolicyApi['resourceRoles']['update']>(async () => ({}) as ResourceRoleRead),
    },
    roles: {
      list: vi.fn(async () => (existing.roles ?? []).map((key) => ({ key }) as RoleRead)),
      create: vi.fn<PolicyApi['roles']['create']>(async () => ({}) as RoleRead),
      update: vi.fn<PolicyApi['roles']['update']>(async () => ({}) as RoleRead),
    },
    tenants: {
      list: vi.fn(async () =>
        (existing.tenants ?? []).map((key) => ({ key }) as TenantRead),
      ) as unknown as PolicyApi['tenants']['list'] & ReturnType<typeof vi.fn>,
      create: vi.fn(async () => ({}) as TenantRead) as unknown as PolicyApi['tenants']['create'] &
        ReturnType<typeof vi.fn>,
    },
  } satisfies PolicyApi;
}

describe('writePolicy', () => {
  it("creates the blog post's policy in an empty environment", async () => {
    const api = fakeApi();
    const log = vi.fn();
    await writePolicy(api, log);
    expect(api.resources.create).toHaveBeenCalledWith({
      key: 'Ticket',
      name: 'Ticket',
      description: "A support ticket, in its company's tenant",
      actions: {
        create: { name: 'Create' },
        read: { name: 'Read' },
        update: { name: 'Update' },
        delete: { name: 'Delete' },
      },
    });
    expect(api.resourceRoles.create).toHaveBeenCalledWith(
      'Ticket',
      expect.objectContaining({ key: 'viewer', permissions: ['read'] }),
    );
    expect(api.roles.create.mock.calls.map(([role]) => [role.key, role.permissions])).toEqual([
      ['admin', ['Ticket:create', 'Ticket:read', 'Ticket:update', 'Ticket:delete']],
      ['agent', ['Ticket:create', 'Ticket:read', 'Ticket:update']],
      ['customer', ['Ticket:create']],
      ['viewer', []],
    ]);
    expect(api.tenants.create).toHaveBeenCalledWith({ key: 'default', name: 'Default Tenant' });
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      'created resource Ticket',
      'created role Ticket#viewer: read',
      'created role admin: Ticket:create, Ticket:read, Ticket:update, Ticket:delete',
      'created role agent: Ticket:create, Ticket:read, Ticket:update',
      'created role customer: Ticket:create',
      'created role viewer: no permissions',
      'created tenant default',
    ]);
  });

  it('updates what is there and creates only what is missing, so it can run again', async () => {
    const api = fakeApi({
      resources: ['Ticket'],
      resourceRoles: ['viewer'],
      roles: ['admin', 'viewer', 'editor'],
      tenants: ['default'],
    });
    await writePolicy(api, () => undefined);
    expect(api.resources.create).not.toHaveBeenCalled();
    expect(api.resources.update).toHaveBeenCalledWith('Ticket', expect.any(Object));
    expect(api.resourceRoles.create).not.toHaveBeenCalled();
    expect(api.resourceRoles.update).toHaveBeenCalledWith('Ticket', 'viewer', {
      name: 'Viewer',
      description: 'May read this one ticket. Its creator gets it.',
      permissions: ['read'],
    });
    expect(api.roles.update.mock.calls.map(([key]) => key)).toEqual(['admin', 'viewer']);
    expect(api.roles.create.mock.calls.map(([role]) => role.key)).toEqual(['agent', 'customer']);
    expect(api.tenants.create).not.toHaveBeenCalled();
  });

  it('names the step that failed, with the API status and body', async () => {
    const api = fakeApi();
    api.roles.list.mockRejectedValueOnce(
      Object.assign(new Error('Request failed'), {
        response: { status: 403, data: { detail: 'API key lacks permission' } },
      }),
    );
    await expect(writePolicy(api, () => undefined)).rejects.toThrow(
      'list roles: Request failed (HTTP 403) {"detail":"API key lacks permission"}',
    );
    expect(api.roles.create).not.toHaveBeenCalled();
  });
});

describe('the policy', () => {
  it.each([
    ['admin', 'delete', true],
    ['agent', 'update', true],
    ['agent', 'delete', false],
    ['customer', 'create', true],
    ['customer', 'read', false],
    ['viewer', 'read', false],
    ['someone', 'read', false],
  ] as const)('%s may %s tickets: %s', (role, action, allowed) => {
    expect(roleAllows(role, action)).toBe(allowed);
  });

  it('lets Ticket#viewer read its ticket and nothing more', () => {
    expect(instanceRoleAllows('viewer', 'read')).toBe(true);
    expect(instanceRoleAllows('viewer', 'update')).toBe(false);
    expect(instanceRoleAllows('admin', 'read')).toBe(false);
  });
});

describe('describeError', () => {
  it('describes values that are not errors, and cuts a long API body', () => {
    expect(describeError('plain')).toBe('plain');
    const err = Object.assign(new Error('Bad'), {
      response: { status: 422, data: 'x'.repeat(2000) },
    });
    expect(describeError(err).length).toBeLessThan(530);
  });
});
