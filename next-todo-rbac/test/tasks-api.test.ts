import { beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, apiResponse } from '#test/http';
import { permitApiError, permitFake } from '#test/permit-fake';
import { resetTasks, SEED_OWNER, type Task } from '@/lib/tasks';
import tasks from '@/pages/api/tasks';

const USER = 'editor@permit-todo.app';

beforeEach(() => {
  resetTasks();
});

async function call(
  method: string,
  init: { query?: Record<string, string>; body?: unknown; user?: string | null } = {},
) {
  const { res, sent } = apiResponse();
  const user = init.user === undefined ? USER : init.user;
  await tasks(
    apiRequest({
      method,
      ...(user === null ? {} : { headers: { user } }),
      ...(init.query === undefined ? {} : { query: init.query }),
      ...(init.body === undefined ? {} : { body: init.body }),
    }),
    res,
  );
  return sent;
}

describe('/api/tasks', () => {
  it('answers 401 without a user header and never asks Permit', async () => {
    const sent = await call('GET', { user: null });
    expect(sent.status).toBe(401);
    expect(sent.body).toEqual({ message: 'unauthorized' });
    expect(permitFake.check).not.toHaveBeenCalled();
  });

  it('answers 401 for an empty user header', async () => {
    expect((await call('GET', { user: '' })).status).toBe(401);
  });

  it('answers 405 for a method that is not a task action', async () => {
    const sent = await call('OPTIONS');
    expect(sent.status).toBe(405);
    expect(sent.headers['allow']).toBe('GET, POST, PUT, PATCH, DELETE');
    expect(permitFake.check).not.toHaveBeenCalled();
  });

  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])(
    'asks Permit whether the user may %s a Task and answers 403 on a deny',
    async (method) => {
      permitFake.check.mockResolvedValueOnce(false);
      const sent = await call(method, {
        query: { id: '1' },
        body: { text: 'x', isCompleted: true },
      });
      expect(permitFake.check).toHaveBeenCalledWith(USER, method.toLowerCase(), {
        type: 'Task',
        attributes: expect.any(Object),
      });
      expect(sent.status).toBe(403);
      expect(sent.body).toEqual({ message: 'forbidden' });
    },
  );

  it('sends no owner when listing the tasks', async () => {
    await call('GET');
    expect(permitFake.check).toHaveBeenCalledWith(USER, 'get', { type: 'Task', attributes: {} });
  });

  it('sends the user as the owner of a new task, and stores them as its owner', async () => {
    const sent = await call('POST', { body: { text: 'Mine' } });
    expect(permitFake.check).toHaveBeenCalledWith(USER, 'post', {
      type: 'Task',
      attributes: { owner: USER },
    });
    expect(sent.body).toMatchObject({ text: 'Mine', owner: USER });
  });

  it.each(['PUT', 'PATCH', 'DELETE'])(
    "sends the stored task's owner on %s, not an owner from the body",
    async (method) => {
      await call(method, {
        query: { id: '1' },
        body: { text: 'x', isCompleted: true, owner: USER },
      });
      expect(permitFake.check).toHaveBeenCalledWith(USER, method.toLowerCase(), {
        type: 'Task',
        attributes: { owner: SEED_OWNER },
      });
    },
  );

  it('keeps the owner when a task is replaced', async () => {
    const sent = await call('PUT', {
      query: { id: '1' },
      body: { text: 'x', isCompleted: true, owner: USER },
    });
    expect(sent.body).toMatchObject({ owner: SEED_OWNER });
  });

  it('leaves the list as it was after a deny', async () => {
    permitFake.check.mockResolvedValueOnce(false);
    await call('DELETE', { query: { id: '1' } });
    const sent = await call('GET');
    expect((sent.body as Task[]).map((t) => t.id)).toEqual([1, 2, 3]);
  });

  it('answers 502 when the PDP cannot be reached', async () => {
    permitFake.check.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const sent = await call('GET');
    expect(sent.status).toBe(502);
    expect(sent.body).toEqual({ message: 'permission check failed' });
  });

  it('answers 502 when the PDP answers with an error', async () => {
    permitFake.check.mockRejectedValueOnce(permitApiError(500));
    expect((await call('GET')).status).toBe(502);
  });

  it('lists the tasks on GET', async () => {
    const sent = await call('GET');
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual([
      { id: 1, text: 'Learn Next.js', isCompleted: true, owner: SEED_OWNER },
      { id: 2, text: 'Learn React.js', isCompleted: false, owner: SEED_OWNER },
      { id: 3, text: 'Learn ReactNative', isCompleted: false, owner: SEED_OWNER },
    ]);
  });

  it('adds a task on POST', async () => {
    const sent = await call('POST', { body: { text: '  Write tests  ', isCompleted: true } });
    expect(sent.status).toBe(201);
    expect(sent.body).toEqual({ id: 4, text: 'Write tests', isCompleted: false, owner: USER });
    expect(((await call('GET')).body as Task[]).length).toBe(4);
  });

  it.each([
    ['no body', undefined],
    ['an empty text', { text: '   ' }],
    ['a text that is not a string', { text: 42 }],
    ['a text over 200 characters', { text: 'x'.repeat(201) }],
  ])('answers 400 to POST with %s', async (_case, body) => {
    expect((await call('POST', { body })).status).toBe(400);
  });

  it('replaces a task on PUT', async () => {
    const sent = await call('PUT', {
      query: { id: '2' },
      body: { text: 'Learn React 19', isCompleted: true },
    });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({
      id: 2,
      text: 'Learn React 19',
      isCompleted: true,
      owner: SEED_OWNER,
    });
  });

  it('answers 400 to PUT without a valid text or isCompleted', async () => {
    expect((await call('PUT', { query: { id: '2' }, body: { text: 'x' } })).status).toBe(400);
    expect(
      (await call('PUT', { query: { id: '2' }, body: { text: '', isCompleted: false } })).status,
    ).toBe(400);
  });

  it('marks a task on PATCH', async () => {
    const sent = await call('PATCH', { query: { id: '3' }, body: { isCompleted: true } });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({
      id: 3,
      text: 'Learn ReactNative',
      isCompleted: true,
      owner: SEED_OWNER,
    });
  });

  it('answers 400 to PATCH when isCompleted is not a boolean', async () => {
    const sent = await call('PATCH', { query: { id: '3' }, body: { isCompleted: 'yes' } });
    expect(sent.status).toBe(400);
  });

  it('deletes a task on DELETE', async () => {
    const sent = await call('DELETE', { query: { id: '1' } });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({ message: 'deleted' });
    expect(((await call('GET')).body as Task[]).map((t) => t.id)).toEqual([2, 3]);
  });

  it.each(['PUT', 'PATCH', 'DELETE'])(
    'answers 404 to %s for a task that does not exist, before asking Permit',
    async (m) => {
      const sent = await call(m, { query: { id: '99' }, body: { text: 'x', isCompleted: true } });
      expect(sent.status).toBe(404);
      expect(permitFake.check).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['missing', undefined],
    ['zero', '0'],
    ['negative', '-1'],
    ['not a number', 'abc'],
  ])('answers 400 to DELETE for an id that is %s', async (_case, id) => {
    const sent = await call('DELETE', id === undefined ? {} : { query: { id } });
    expect(sent.status).toBe(400);
    expect(sent.body).toEqual({ message: 'invalid id' });
  });
});
