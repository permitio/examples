import type { ResourceRead, RoleRead } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import { roleAllows } from '#src/policy';
import { describeError, type PolicyApi, writePolicy } from '#src/write-policy';

function fakeApi(existing: { resources?: string[]; roles?: string[] } = {}) {
  const api = {
    resources: {
      list: vi.fn(async () => (existing.resources ?? []).map((key) => ({ key }) as ResourceRead)),
      create: vi.fn(async () => ({}) as ResourceRead),
      update: vi.fn(async () => ({}) as ResourceRead),
    },
    roles: {
      list: vi.fn(async () => (existing.roles ?? []).map((key) => ({ key }) as RoleRead)),
      create: vi.fn(async () => ({}) as RoleRead),
      update: vi.fn(async () => ({}) as RoleRead),
    },
  } satisfies PolicyApi;
  return api;
}

describe('writePolicy', () => {
  it('creates the resource and both roles in an empty environment', async () => {
    const api = fakeApi();
    const log = vi.fn();
    await writePolicy(api, log);
    expect(api.resources.create).toHaveBeenCalledWith({
      key: 'hello',
      name: 'Hello',
      description: 'The greeting the demo page sends',
      actions: { say: { name: 'Say' }, wave: { name: 'Wave' } },
    });
    expect(api.roles.create.mock.calls).toEqual([
      [
        {
          key: 'admin',
          name: 'Admin',
          description: 'May say and wave hello',
          permissions: ['hello:say', 'hello:wave'],
        },
      ],
      [
        {
          key: 'viewer',
          name: 'Viewer',
          description: 'May only wave hello',
          permissions: ['hello:wave'],
        },
      ],
    ]);
    expect(api.resources.update).not.toHaveBeenCalled();
    expect(api.roles.update).not.toHaveBeenCalled();
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      'created resource hello',
      'created role admin: hello:say, hello:wave',
      'created role viewer: hello:wave',
    ]);
  });

  it('updates what is there and creates only what is missing, so it can run again', async () => {
    const api = fakeApi({ resources: ['hello', 'other'], roles: ['admin', 'editor'] });
    await writePolicy(api, () => undefined);
    expect(api.resources.create).not.toHaveBeenCalled();
    expect(api.resources.update).toHaveBeenCalledWith('hello', {
      name: 'Hello',
      description: 'The greeting the demo page sends',
      actions: { say: { name: 'Say' }, wave: { name: 'Wave' } },
    });
    expect(api.roles.update).toHaveBeenCalledWith('admin', {
      name: 'Admin',
      description: 'May say and wave hello',
      permissions: ['hello:say', 'hello:wave'],
    });
    expect(api.roles.create).toHaveBeenCalledTimes(1);
    expect(api.roles.create).toHaveBeenCalledWith(expect.objectContaining({ key: 'viewer' }));
  });

  it('names the step that failed, with the API status and body', async () => {
    const api = fakeApi();
    const apiError = Object.assign(new Error('Request failed'), {
      response: { status: 403, data: { detail: 'API key lacks permission' } },
    });
    api.roles.list.mockRejectedValueOnce(apiError);
    await expect(writePolicy(api, () => undefined)).rejects.toThrow(
      'list roles: Request failed (HTTP 403) {"detail":"API key lacks permission"}',
    );
    expect(api.roles.create).not.toHaveBeenCalled();
  });
});

describe('the policy', () => {
  it.each([
    ['admin', 'say', true],
    ['admin', 'wave', true],
    ['viewer', 'say', false],
    ['viewer', 'wave', true],
    ['someone', 'wave', false],
  ] as const)('%s may %s: %s', (role, action, allowed) => {
    expect(roleAllows(role, action)).toBe(allowed);
  });
});

describe('describeError', () => {
  it('describes values that are not errors', () => {
    expect(describeError('plain')).toBe('plain');
  });

  it('cuts a long API body', () => {
    const err = Object.assign(new Error('Bad'), {
      response: { status: 422, data: 'x'.repeat(2000) },
    });
    expect(describeError(err).length).toBeLessThan(530);
  });
});
