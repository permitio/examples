import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeClient } from '@/test/fake-permit';

vi.mock('permitio', async (original) => ({
  ...(await original<typeof import('permitio')>()),
  Permit: (await import('@/test/fake-permit')).FakePermit,
}));

const { documentPermissions, getEnvironmentId } = await import('@/lib/permit');

beforeEach(() => {
  vi.clearAllMocks();
  fakeClient.config.apiContext.environment = 'env-id-from-key';
});

describe('documentPermissions', () => {
  it('asks the PDP about each document action in the tenant', async () => {
    fakeClient.bulkCheck.mockResolvedValue([true, true, false]);
    await expect(documentPermissions('bob@example.com', 'east')).resolves.toEqual({
      read: true,
      update: true,
      delete: false,
    });
    expect(fakeClient.bulkCheck).toHaveBeenCalledWith(
      ['read', 'update', 'delete'].map((action) => ({
        user: 'bob@example.com',
        action,
        resource: { type: 'document', tenant: 'east' },
      })),
    );
  });

  it('counts a missing decision as a deny', async () => {
    fakeClient.bulkCheck.mockResolvedValue([true]);
    await expect(documentPermissions('carol@example.com', 'default')).resolves.toEqual({
      read: true,
      update: false,
      delete: false,
    });
  });
});

describe('getEnvironmentId', () => {
  it('fails for a key that is not environment-level, and asks again on the next call', async () => {
    fakeClient.config.apiContext.environment = null;
    await expect(getEnvironmentId()).rejects.toThrow('not an environment-level key');
    fakeClient.config.apiContext.environment = 'env-id-from-key';
    await expect(getEnvironmentId()).resolves.toBe('env-id-from-key');
    expect(fakeClient.api.ensureAccessLevel).toHaveBeenCalledTimes(2);
  });
});
