import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, apiResponse, sessionCookie } from '#test/http';
import { permitApiError, permitFake } from '#test/permit-fake';
import { resetTasks, type Task } from '@/lib/tasks';
import tasks from '@/pages/api/tasks';

const ALICE = { sub: 'auth0|alice', name: 'Alice', email: 'alice@example.com' };
let cookie: string;

beforeAll(async () => {
  cookie = await sessionCookie(ALICE);
});

beforeEach(() => {
  resetTasks();
});

async function call(
  method: string,
  init: { query?: Record<string, string>; body?: unknown; signedIn?: boolean } = {},
) {
  const { res, sent } = apiResponse();
  await tasks(
    apiRequest({
      method,
      ...(init.signedIn === false ? {} : { cookie }),
      ...(init.query === undefined ? {} : { query: init.query }),
      ...(init.body === undefined ? {} : { body: init.body }),
    }),
    res,
  );
  return sent;
}

describe('/api/tasks', () => {
  it('answers 401 without an Auth0 session and never asks Permit', async () => {
    const sent = await call('GET', { signedIn: false });
    expect(sent.status).toBe(401);
    expect(sent.body).toEqual({ message: 'unauthorized' });
    expect(permitFake.check).not.toHaveBeenCalled();
  });

  it('answers 401 for a session cookie it cannot decrypt', async () => {
    const { res, sent } = apiResponse();
    await tasks(apiRequest({ method: 'GET', cookie: '__session=not-a-session' }), res);
    expect(sent.status).toBe(401);
  });

  it('answers 405 for a method that is not a task action', async () => {
    const sent = await call('OPTIONS');
    expect(sent.status).toBe(405);
    expect(sent.headers['allow']).toBe('GET, POST, PUT, PATCH, DELETE');
    expect(permitFake.check).not.toHaveBeenCalled();
  });

  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])(
    'asks Permit whether the Auth0 user may %s a task and answers 403 on a deny',
    async (method) => {
      permitFake.check.mockResolvedValueOnce(false);
      const sent = await call(method, {
        query: { id: '1' },
        body: { text: 'x', isCompleted: true },
      });
      expect(permitFake.check).toHaveBeenCalledWith('auth0|alice', method.toLowerCase(), 'task');
      expect(sent.status).toBe(403);
      expect(sent.body).toEqual({ message: 'forbidden' });
    },
  );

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

  it('lists the tasks on GET', async () => {
    const sent = await call('GET');
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual([
      { id: 1, text: 'Learn Next.js', isCompleted: true },
      { id: 2, text: 'Learn React', isCompleted: false },
      { id: 3, text: 'Learn Permit.io', isCompleted: false },
    ]);
  });

  it('adds a task on POST', async () => {
    const sent = await call('POST', { body: { text: '  Write tests  ', isCompleted: true } });
    expect(sent.status).toBe(201);
    expect(sent.body).toEqual({ id: 4, text: 'Write tests', isCompleted: false });
    expect(((await call('GET')).body as Task[]).length).toBe(4);
  });

  it.each([
    ['no body', undefined],
    ['an empty text', { text: '   ' }],
    ['a text that is not a string', { text: 42 }],
    ['a text over 200 characters', { text: 'x'.repeat(201) }],
  ])('answers 400 to POST with %s', async (_case, body) => {
    const sent = await call('POST', { body });
    expect(sent.status).toBe(400);
  });

  it('replaces a task on PUT', async () => {
    const sent = await call('PUT', {
      query: { id: '2' },
      body: { text: 'Learn React 19', isCompleted: true },
    });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({ id: 2, text: 'Learn React 19', isCompleted: true });
  });

  it('answers 400 to PUT without a valid text or isCompleted', async () => {
    expect((await call('PUT', { query: { id: '2' }, body: { text: 'x' } })).status).toBe(400);
    expect(
      (await call('PUT', { query: { id: '2' }, body: { text: '', isCompleted: false } })).status,
    ).toBe(400);
  });

  it('ticks a task on PATCH', async () => {
    const sent = await call('PATCH', { query: { id: '3' }, body: { isCompleted: true } });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({ id: 3, text: 'Learn Permit.io', isCompleted: true });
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
    'answers 404 to %s for a task that does not exist',
    async (m) => {
      const sent = await call(m, { query: { id: '99' }, body: { text: 'x', isCompleted: true } });
      expect(sent.status).toBe(404);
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

  it('keeps answering when Permit errors are API errors too', async () => {
    permitFake.check.mockRejectedValueOnce(permitApiError(500));
    expect((await call('GET')).status).toBe(502);
  });
});
