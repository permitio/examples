import { describe, expect, it, vi } from 'vitest';
import {
  type Caller,
  checkPermission,
  type Deps,
  syncUser,
  updateCreatorRole,
} from '#functions/handlers';

const ALICE: Caller = { id: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com' };
const BOB_ID = '22222222-2222-4222-8222-222222222222';
const POLL = '33333333-3333-4333-8333-333333333333';

/** Dependencies with the given caller and poll creator, and a Permit that records every call. */
function fakeDeps(caller: Caller | null, creator: string | null = ALICE.id) {
  const permit = {
    check: vi.fn(async () => true),
    syncUser: vi.fn(async () => undefined),
    assignRole: vi.fn(async () => undefined),
    createResourceInstance: vi.fn(async () => undefined),
  };
  const deps: Deps = {
    caller: vi.fn(async () => caller),
    pollCreator: vi.fn(async () => creator),
    permit,
  };
  return { deps, permit };
}

describe('syncUser', () => {
  it('syncs the caller with their user name and gives them the authenticated role', async () => {
    const { deps, permit } = fakeDeps({ ...ALICE, userName: 'alice' });
    await expect(syncUser(deps)).resolves.toEqual({
      status: 200,
      body: { message: 'User synced.', success: true },
    });
    expect(permit.syncUser).toHaveBeenCalledWith({
      key: ALICE.id,
      email: ALICE.email,
      first_name: 'alice',
    });
    expect(permit.assignRole).toHaveBeenCalledWith({
      user: ALICE.id,
      role: 'authenticated',
      tenant: 'default',
    });
  });

  it('sends no email or name the caller does not have', async () => {
    const { deps, permit } = fakeDeps({ id: ALICE.id });
    await syncUser(deps);
    expect(permit.syncUser).toHaveBeenCalledWith({ key: ALICE.id });
  });

  it('answers 401 without a signed-in caller and calls Permit for nobody', async () => {
    const { deps, permit } = fakeDeps(null);
    await expect(syncUser(deps)).resolves.toMatchObject({ status: 401 });
    expect(permit.syncUser).not.toHaveBeenCalled();
    expect(permit.assignRole).not.toHaveBeenCalled();
  });

  it('lets a Permit failure through, for the HTTP wrapper to answer 500', async () => {
    const { deps, permit } = fakeDeps(ALICE);
    permit.syncUser.mockRejectedValueOnce(new Error('Permit is down'));
    await expect(syncUser(deps)).rejects.toThrow('Permit is down');
    expect(permit.assignRole).not.toHaveBeenCalled();
  });
});

describe('updateCreatorRole', () => {
  it('adds the poll with its creator and makes the creator its creator role', async () => {
    const { deps, permit } = fakeDeps(ALICE);
    await expect(updateCreatorRole({ pollId: POLL }, deps)).resolves.toMatchObject({
      status: 200,
      body: { success: true },
    });
    expect(deps.pollCreator).toHaveBeenCalledWith(POLL);
    expect(permit.createResourceInstance).toHaveBeenCalledWith({
      resource: 'polls',
      key: POLL,
      tenant: 'default',
      attributes: { createdBy: ALICE.id },
    });
    expect(permit.assignRole).toHaveBeenCalledWith({
      user: ALICE.id,
      role: 'creator',
      tenant: 'default',
      resource_instance: `polls:${POLL}`,
    });
  });

  it('refuses a caller who did not create the poll', async () => {
    const { deps, permit } = fakeDeps(ALICE, BOB_ID);
    await expect(updateCreatorRole({ pollId: POLL }, deps)).resolves.toEqual({
      status: 403,
      body: { error: 'Only the poll creator can do this.' },
    });
    expect(permit.createResourceInstance).not.toHaveBeenCalled();
    expect(permit.assignRole).not.toHaveBeenCalled();
  });

  it('ignores a userId in the body: the caller is always the token user', async () => {
    const { deps, permit } = fakeDeps(ALICE);
    await updateCreatorRole({ pollId: POLL, userId: BOB_ID }, deps);
    expect(permit.assignRole).toHaveBeenCalledWith(expect.objectContaining({ user: ALICE.id }));
  });

  it('answers 404 for a poll that does not exist', async () => {
    const { deps } = fakeDeps(ALICE, null);
    await expect(updateCreatorRole({ pollId: POLL }, deps)).resolves.toMatchObject({
      status: 404,
    });
  });

  it.each([undefined, null, 'string', {}, { pollId: 42 }, { pollId: 'not-a-uuid' }])(
    'answers 400 for the body %j',
    async (body) => {
      const { deps } = fakeDeps(ALICE);
      await expect(updateCreatorRole(body, deps)).resolves.toMatchObject({ status: 400 });
      expect(deps.caller).not.toHaveBeenCalled();
    },
  );

  it('answers 401 without a signed-in caller', async () => {
    const { deps, permit } = fakeDeps(null);
    await expect(updateCreatorRole({ pollId: POLL }, deps)).resolves.toMatchObject({
      status: 401,
    });
    expect(permit.assignRole).not.toHaveBeenCalled();
  });
});

describe('checkPermission', () => {
  it.each(['read', 'update', 'delete', 'vote'])(
    'asks the PDP about %s with the creator from the database',
    async (operation) => {
      const { deps, permit } = fakeDeps(ALICE, BOB_ID);
      await expect(checkPermission({ operation, key: POLL }, deps)).resolves.toEqual({
        status: 200,
        body: { permitted: true },
      });
      expect(permit.check).toHaveBeenCalledWith(ALICE.id, operation, {
        type: 'polls',
        key: POLL,
        tenant: 'default',
        attributes: { createdBy: BOB_ID },
      });
    },
  );

  it('passes on a denial', async () => {
    const { deps, permit } = fakeDeps(ALICE);
    permit.check.mockResolvedValueOnce(false);
    await expect(checkPermission({ operation: 'vote', key: POLL }, deps)).resolves.toEqual({
      status: 200,
      body: { permitted: false },
    });
  });

  it('checks for the token user, not a userId in the body', async () => {
    const { deps, permit } = fakeDeps(ALICE);
    await checkPermission({ userId: BOB_ID, operation: 'delete', key: POLL }, deps);
    expect(permit.check).toHaveBeenCalledWith(ALICE.id, 'delete', expect.anything());
  });

  it.each([
    [{ operation: 'create', key: POLL }, 'operation must be one of read, update, delete, vote.'],
    [{ operation: 'vote' }, 'key must be a poll ID.'],
    [{ operation: 'vote', key: 'poll-1' }, 'key must be a poll ID.'],
    [null, 'operation must be one of read, update, delete, vote.'],
  ])('answers 400 for %j', async (body, error) => {
    const { deps, permit } = fakeDeps(ALICE);
    await expect(checkPermission(body, deps)).resolves.toEqual({ status: 400, body: { error } });
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('answers 404 for a poll that does not exist, without asking the PDP', async () => {
    const { deps, permit } = fakeDeps(ALICE, null);
    await expect(checkPermission({ operation: 'read', key: POLL }, deps)).resolves.toMatchObject({
      status: 404,
    });
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('answers 401 without a signed-in caller', async () => {
    const { deps, permit } = fakeDeps(null);
    await expect(checkPermission({ operation: 'read', key: POLL }, deps)).resolves.toMatchObject({
      status: 401,
    });
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('lets a PDP failure through, for the HTTP wrapper to answer 500', async () => {
    const { deps, permit } = fakeDeps(ALICE);
    permit.check.mockRejectedValueOnce(new Error('PDP unreachable'));
    await expect(checkPermission({ operation: 'read', key: POLL }, deps)).rejects.toThrow(
      'PDP unreachable',
    );
  });
});
