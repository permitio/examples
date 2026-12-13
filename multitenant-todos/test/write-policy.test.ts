import { describe, expect, it, vi } from 'vitest';
import { RESOURCES, ROLES, roleAllows } from '#src/policy';
import { writePolicy, type PolicyApi } from '#src/write-policy';

function fakeApi(existing: { resources: string[]; roles: string[] }) {
  return {
    resources: {
      list: vi.fn(async () => existing.resources.map((key) => ({ key }))),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
    roles: {
      list: vi.fn(async () => existing.roles.map((key) => ({ key }))),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
  };
}

describe('writePolicy', () => {
  it('creates what is missing', async () => {
    const api = fakeApi({ resources: [], roles: [] });
    const lines: string[] = [];
    await writePolicy(api as unknown as PolicyApi, (line) => lines.push(line));
    expect(api.resources.create).toHaveBeenCalledTimes(RESOURCES.length);
    expect(api.roles.create).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'viewer', permissions: ['board:read', 'task:read'] }),
    );
    expect(lines).toContain('created role viewer: board:read, task:read');
  });

  it('updates what exists, so it is safe to run again', async () => {
    const api = fakeApi({ resources: ['board', 'task'], roles: ['admin', 'viewer'] });
    await writePolicy(api as unknown as PolicyApi, () => undefined);
    expect(api.resources.create).not.toHaveBeenCalled();
    expect(api.roles.create).not.toHaveBeenCalled();
    expect(api.resources.update).toHaveBeenCalledWith(
      'board',
      expect.objectContaining({ name: 'Board' }),
    );
    expect(api.roles.update).toHaveBeenCalledTimes(ROLES.length);
  });

  it('names the call that failed', async () => {
    const api = fakeApi({ resources: [], roles: [] });
    api.roles.list.mockRejectedValueOnce(new Error('boom'));
    await expect(writePolicy(api as unknown as PolicyApi, () => undefined)).rejects.toThrow(
      'list roles: boom',
    );
  });
});

describe('roleAllows', () => {
  it('gives a viewer reads only', () => {
    expect(roleAllows('viewer', 'task:read')).toBe(true);
    expect(roleAllows('viewer', 'task:create')).toBe(false);
    expect(roleAllows('admin', 'board:share')).toBe(true);
    expect(roleAllows('owner', 'task:read')).toBe(false);
  });
});
