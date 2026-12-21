import { PermitApiError } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import { type PolicyApi, writePolicy } from '#src/write-policy';

function conflict(): Error {
  const axiosError = Object.assign(new Error('Request failed with status code 409'), {
    isAxiosError: true,
    response: { status: 409, data: { error_code: 'DUPLICATE_ENTITY' } },
  });
  return new PermitApiError('conflict', axiosError as never);
}

function fakeApi(existing = false) {
  const create = () => vi.fn(async () => (existing ? Promise.reject(conflict()) : {}));
  const api = {
    tenants: { create: create(), update: vi.fn(async () => ({})) },
    resources: { create: create(), update: vi.fn(async () => ({})) },
    roles: { create: create(), update: vi.fn(async () => ({})) },
  };
  return { api, policyApi: api as unknown as PolicyApi };
}

describe('writePolicy', () => {
  it('creates the tenant, the card and the two roles', async () => {
    const { api, policyApi } = fakeApi();
    const log = vi.fn();
    await writePolicy(policyApi, log);
    expect(api.tenants.create).toHaveBeenCalledWith(expect.objectContaining({ key: 'FusionAuth' }));
    expect(api.resources.create).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'card',
        actions: {
          'view-personal-info': { name: 'View personal info' },
          'view-gpg-key': { name: 'View GPG key' },
        },
      }),
    );
    expect(api.roles.create).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'stranger', permissions: ['card:view-personal-info'] }),
    );
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      'created tenant FusionAuth',
      'created resource card',
      'created role friend',
      'created role stranger',
    ]);
    expect(api.roles.update).not.toHaveBeenCalled();
  });

  it('updates what exists, so a second run puts the permissions back', async () => {
    const { api, policyApi } = fakeApi(true);
    const log = vi.fn();
    await writePolicy(policyApi, log);
    expect(api.tenants.update).toHaveBeenCalledWith('FusionAuth', {
      name: 'FusionAuth',
      description: expect.any(String),
    });
    expect(api.resources.update).toHaveBeenCalledWith(
      'card',
      expect.not.objectContaining({ key: 'card' }),
    );
    expect(api.roles.update).toHaveBeenCalledWith('friend', {
      name: 'Friend',
      description: expect.any(String),
      permissions: ['card:view-personal-info', 'card:view-gpg-key'],
    });
    expect(log).toHaveBeenLastCalledWith('updated role stranger');
  });

  it('stops at an error that is not a conflict, saying what it was writing', async () => {
    const { api, policyApi } = fakeApi();
    api.resources.create.mockRejectedValueOnce(
      Object.assign(new Error('Request failed'), { response: { status: 403, data: 'no' } }),
    );
    await expect(writePolicy(policyApi, vi.fn())).rejects.toThrow(
      'create resource card: Request failed (HTTP 403) "no"',
    );
    expect(api.roles.create).not.toHaveBeenCalled();
  });

  it('says when the update after a conflict fails', async () => {
    const { api, policyApi } = fakeApi(true);
    api.tenants.update.mockRejectedValueOnce(new Error('timeout'));
    await expect(writePolicy(policyApi, vi.fn())).rejects.toThrow(
      'update tenant FusionAuth: timeout',
    );
  });
});
