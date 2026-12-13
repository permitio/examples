import type { ResourceRead, RoleCreate, RoleRead } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import { DOCUMENT, roleAllows, ROLES } from '#src/policy';
import { type PolicyApi, writePolicy } from '#src/write-policy';

function fakeApi(existing: { resources?: string[]; roles?: string[] } = {}) {
  return {
    resources: {
      list: vi.fn(async () => (existing.resources ?? []).map((key) => ({ key }) as ResourceRead)),
      create: vi.fn(async () => ({}) as ResourceRead),
      update: vi.fn(async () => ({}) as ResourceRead),
    },
    roles: {
      list: vi.fn(async () => (existing.roles ?? []).map((key) => ({ key }) as RoleRead)),
      create: vi.fn(async (_role: RoleCreate) => ({}) as RoleRead),
      update: vi.fn(async () => ({}) as RoleRead),
    },
  } satisfies PolicyApi;
}

describe('writePolicy', () => {
  it('creates the resource and every role in an empty environment', async () => {
    const api = fakeApi();
    const log = vi.fn();
    await writePolicy(api, log);
    expect(api.resources.create).toHaveBeenCalledWith(DOCUMENT);
    expect(api.roles.create.mock.calls.map(([role]) => role)).toEqual(
      ROLES.map((r) => ({ ...r, permissions: [...r.permissions] })),
    );
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      'created resource document',
      'created role stytch_member: document:read',
      'created role editor: document:read, document:edit',
      'created role stytch_admin: document:read, document:edit, document:delete',
    ]);
  });

  it('updates what is there and creates only what is missing, so it can run again', async () => {
    const api = fakeApi({ resources: ['document'], roles: ['stytch_member', 'other'] });
    await writePolicy(api, () => undefined);
    expect(api.resources.create).not.toHaveBeenCalled();
    const { key: _key, ...update } = DOCUMENT;
    expect(api.resources.update).toHaveBeenCalledWith('document', update);
    expect(api.roles.update).toHaveBeenCalledWith('stytch_member', {
      name: 'Stytch member',
      description: 'Every Stytch member: may read documents',
      permissions: ['document:read'],
    });
    expect(api.roles.create.mock.calls.map(([role]) => role.key)).toEqual([
      'editor',
      'stytch_admin',
    ]);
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
  });
});

describe('roleAllows', () => {
  it('follows the permissions in ROLES', () => {
    expect(roleAllows('stytch_admin', 'delete')).toBe(true);
    expect(roleAllows('editor', 'edit')).toBe(true);
    expect(roleAllows('editor', 'delete')).toBe(false);
    expect(roleAllows('stytch_member', 'edit')).toBe(false);
    expect(roleAllows('unknown', 'read')).toBe(false);
  });
});
