import { describe, expect, it, vi } from 'vitest';
import { type Caller, checkPermission, createUser, type Deps, todos } from '#functions/handlers';

const ALICE: Caller = { id: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com' };
const TODO = { type: 'todo', tenant: 'todo-tenant' };

/** Dependencies with the given caller, and a Permit and a to-do store that record every call. */
function fakeDeps(caller: Caller | null, { exists = false, allow = true } = {}) {
  const permit = {
    check: vi.fn(async () => allow),
    userExists: vi.fn(async () => exists),
    syncUser: vi.fn(async () => undefined),
    assignRole: vi.fn(async () => undefined),
  };
  const store = {
    insert: vi.fn(async () => undefined),
    update: vi.fn(async () => true),
    remove: vi.fn(async () => true),
  };
  const deps: Deps = {
    caller: vi.fn(async () => caller),
    permit,
    todos: store,
    sleep: vi.fn(async () => undefined),
  };
  return { deps, permit, store };
}

describe('createUser', () => {
  it('syncs a new caller and gives them the Employee role in todo-tenant', async () => {
    const { deps, permit } = fakeDeps(ALICE);
    await expect(createUser(deps)).resolves.toMatchObject({ status: 200 });
    expect(permit.userExists).toHaveBeenCalledWith(ALICE.id);
    expect(permit.syncUser).toHaveBeenCalledWith({ key: ALICE.id, email: ALICE.email });
    expect(permit.assignRole).toHaveBeenCalledWith({
      user: ALICE.id,
      role: 'Employee',
      tenant: 'todo-tenant',
    });
  });

  it('answers once the PDP allows the new Employee read, checking every 500 ms', async () => {
    const { deps, permit } = fakeDeps(ALICE);
    permit.check.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    await expect(createUser(deps)).resolves.toEqual({
      status: 200,
      body: { message: 'User created with the Employee role.' },
    });
    expect(permit.check).toHaveBeenCalledTimes(3);
    expect(permit.check).toHaveBeenCalledWith(ALICE.id, 'read', TODO);
    expect(deps.sleep).toHaveBeenCalledTimes(2);
    expect(deps.sleep).toHaveBeenCalledWith(500);
  });

  it('gives up waiting after 20 checks and still answers 200', async () => {
    const { deps, permit } = fakeDeps(ALICE, { allow: false });
    await expect(createUser(deps)).resolves.toMatchObject({
      status: 200,
      body: { message: expect.stringContaining('has not loaded it yet') },
    });
    expect(permit.check).toHaveBeenCalledTimes(20);
    expect(deps.sleep).toHaveBeenCalledTimes(19);
  });

  it('only syncs a caller Permit has already, so their roles stay as an admin set them', async () => {
    const { deps, permit } = fakeDeps(ALICE, { exists: true });
    await expect(createUser(deps)).resolves.toMatchObject({ status: 200 });
    expect(permit.syncUser).toHaveBeenCalledWith({ key: ALICE.id, email: ALICE.email });
    expect(permit.assignRole).not.toHaveBeenCalled();
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('sends no email the caller does not have', async () => {
    const { deps, permit } = fakeDeps({ id: ALICE.id });
    await createUser(deps);
    expect(permit.syncUser).toHaveBeenCalledWith({ key: ALICE.id });
  });

  it('answers 401 without a signed-in caller and calls Permit for nobody', async () => {
    const { deps, permit } = fakeDeps(null);
    await expect(createUser(deps)).resolves.toMatchObject({ status: 401 });
    expect(permit.syncUser).not.toHaveBeenCalled();
    expect(permit.assignRole).not.toHaveBeenCalled();
  });

  it('lets a Permit failure through, for the HTTP wrapper to answer 500', async () => {
    const { deps, permit } = fakeDeps(ALICE);
    permit.syncUser.mockRejectedValueOnce(new Error('Permit is down'));
    await expect(createUser(deps)).rejects.toThrow('Permit is down');
    expect(permit.assignRole).not.toHaveBeenCalled();
  });
});

describe('checkPermission', () => {
  it.each([true, false])('answers the PDP decision (%s) for the caller', async (allow) => {
    const { deps, permit } = fakeDeps(ALICE, { allow });
    await expect(checkPermission({ action: 'create' }, deps)).resolves.toEqual({
      status: 200,
      body: { permitted: allow },
    });
    expect(permit.check).toHaveBeenCalledWith(ALICE.id, 'create', TODO);
  });

  it.each([undefined, 'vote', 7, null])('answers 400 for the action %s', async (action) => {
    const { deps, permit } = fakeDeps(ALICE);
    await expect(checkPermission({ action }, deps)).resolves.toMatchObject({ status: 400 });
    await expect(checkPermission('create', deps)).resolves.toMatchObject({ status: 400 });
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('answers 401 without a signed-in caller', async () => {
    const { deps, permit } = fakeDeps(null);
    await expect(checkPermission({ action: 'read' }, deps)).resolves.toMatchObject({ status: 401 });
    expect(permit.check).not.toHaveBeenCalled();
  });
});

describe('todos', () => {
  it('creates a to-do, trimmed, once Permit allows create', async () => {
    const { deps, permit, store } = fakeDeps(ALICE);
    await expect(todos({ action: 'create', todo: '  Ship it ' }, deps)).resolves.toEqual({
      status: 200,
      body: { permitted: true },
    });
    expect(permit.check).toHaveBeenCalledWith(ALICE.id, 'create', TODO);
    expect(store.insert).toHaveBeenCalledWith('Ship it');
  });

  it('updates the text or the done state once Permit allows update', async () => {
    const { deps, permit, store } = fakeDeps(ALICE);
    await todos({ action: 'update', id: 3, todo: 'New text' }, deps);
    await todos({ action: 'update', id: 3, isdone: true }, deps);
    expect(permit.check).toHaveBeenCalledWith(ALICE.id, 'update', TODO);
    expect(store.update).toHaveBeenNthCalledWith(1, 3, { todo: 'New text' });
    expect(store.update).toHaveBeenNthCalledWith(2, 3, { isdone: true });
  });

  it('deletes a to-do once Permit allows delete', async () => {
    const { deps, permit, store } = fakeDeps(ALICE);
    await expect(todos({ action: 'delete', id: 9 }, deps)).resolves.toMatchObject({ status: 200 });
    expect(permit.check).toHaveBeenCalledWith(ALICE.id, 'delete', TODO);
    expect(store.remove).toHaveBeenCalledWith(9);
  });

  it.each([
    { action: 'create', todo: 'x' },
    { action: 'update', id: 1, isdone: true },
    { action: 'delete', id: 1 },
  ])('answers 403 and writes nothing when Permit denies $action', async (body) => {
    const { deps, store } = fakeDeps(ALICE, { allow: false });
    await expect(todos(body, deps)).resolves.toEqual({
      status: 403,
      body: { error: `Permit denied ${body.action} on todos.`, permitted: false },
    });
    expect(store.insert).not.toHaveBeenCalled();
    expect(store.update).not.toHaveBeenCalled();
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('answers 404 when the to-do to change does not exist', async () => {
    const { deps, store } = fakeDeps(ALICE);
    store.update.mockResolvedValueOnce(false);
    store.remove.mockResolvedValueOnce(false);
    await expect(todos({ action: 'update', id: 4, isdone: false }, deps)).resolves.toMatchObject({
      status: 404,
    });
    await expect(todos({ action: 'delete', id: 4 }, deps)).resolves.toMatchObject({ status: 404 });
  });

  it.each([
    ['no action', {}],
    ['an unknown action', { action: 'read' }],
    ['an empty to-do', { action: 'create', todo: '   ' }],
    ['a to-do that is not text', { action: 'create', todo: 5 }],
    ['a to-do over 200 characters', { action: 'create', todo: 'x'.repeat(201) }],
    ['no id', { action: 'delete' }],
    ['a text id', { action: 'delete', id: '1' }],
    ['a zero id', { action: 'update', id: 0, isdone: true }],
    ['a fractional id', { action: 'update', id: 1.5, isdone: true }],
    ['an update with no change', { action: 'update', id: 1 }],
    ['a body that is not an object', 'delete'],
  ])('answers 400 for %s, before asking Permit', async (_name, body) => {
    const { deps, permit } = fakeDeps(ALICE);
    await expect(todos(body, deps)).resolves.toMatchObject({ status: 400 });
    expect(permit.check).not.toHaveBeenCalled();
    expect(deps.caller).not.toHaveBeenCalled();
  });

  it('accepts a to-do of exactly 200 characters', async () => {
    const { deps, store } = fakeDeps(ALICE);
    await expect(todos({ action: 'create', todo: 'x'.repeat(200) }, deps)).resolves.toMatchObject({
      status: 200,
    });
    expect(store.insert).toHaveBeenCalledOnce();
  });

  it('answers 401 without a signed-in caller and writes nothing', async () => {
    const { deps, permit, store } = fakeDeps(null);
    await expect(todos({ action: 'delete', id: 1 }, deps)).resolves.toMatchObject({ status: 401 });
    expect(permit.check).not.toHaveBeenCalled();
    expect(store.remove).not.toHaveBeenCalled();
  });
});
