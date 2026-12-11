import { afterEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET, POST, PUT } from '@/app/api/projects/route';
import { count, denied, fakeTrino, maskedWrite, oneLine } from '@/test/fake-trino';
import { apiRequest } from '@/test/http';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const projectRow = [1, 'Website Redesign', 'Modernize ...', 'active', 'admin', '2026-12-01 10:00'];
const projectColumns = ['id', 'name', 'description', 'status', 'created_by', 'created_at'];

describe('GET /api/projects', () => {
  it('returns the rows Trino lets the user see, as that user', async () => {
    const calls = fakeTrino(() => ({ columns: projectColumns, data: [projectRow] }));

    const response = await GET(apiRequest('/api/projects', { user: 'alice' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      {
        id: 1,
        name: 'Website Redesign',
        description: 'Modernize ...',
        status: 'active',
        createdBy: 'admin',
        createdAt: '2026-12-01 10:00',
      },
    ]);
    expect(calls.map(({ sql, user }) => ({ sql, user }))).toEqual([
      { sql: 'SELECT * FROM projects ORDER BY id', user: 'alice' },
    ]);
  });

  it("answers 403 with Trino's reason when the PDP denies the query", async () => {
    fakeTrino(() => denied('Cannot execute query'));

    const response = await GET(apiRequest('/api/projects', { user: 'dave' }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: 'Permission denied: you may not view projects',
      details: 'Access Denied: Cannot execute query',
    });
  });

  it('answers 401 without a user and 400 for a malformed one, before asking Trino', async () => {
    const calls = fakeTrino(() => count(0));

    expect((await GET(apiRequest('/api/projects'))).status).toBe(401);
    expect((await GET(apiRequest('/api/projects', { user: "x' OR '1" }))).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('answers 500, not 403, for a Trino error that is not a deny', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fakeTrino(() => ({ error: { message: 'Table not found', errorName: 'TABLE_NOT_FOUND' } }));

    const response = await GET(apiRequest('/api/projects', { user: 'admin' }));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Could not view projects',
      details: 'Table not found',
    });
  });

  it('answers 500 when Trino fails for another reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', async () => new Response('down', { status: 503 }));

    const response = await GET(apiRequest('/api/projects', { user: 'admin' }));

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: 'Could not view projects' });
  });
});

describe('POST /api/projects', () => {
  it('answers 403 when Trino refuses an insert into a table it masks for the user', async () => {
    fakeTrino((sql) =>
      sql.startsWith('SELECT')
        ? { columns: ['id'], data: [[3]] }
        : maskedWrite('Insert into table with column masks is not supported'),
    );

    const response = await POST(
      apiRequest('/api/projects', {
        method: 'POST',
        user: 'alice',
        body: { name: 'New', status: 'active' },
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: 'Permission denied: you may not create projects',
      details: expect.stringContaining('masks columns of this table for you'),
    });
  });

  it('inserts with the next id and literal timestamps, as the user', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-11T09:00:00.000Z'), toFake: ['Date'] });
    const calls = fakeTrino((sql) =>
      sql.startsWith('SELECT') ? { columns: ['id'], data: [[5]] } : count(1),
    );

    const response = await POST(
      apiRequest('/api/projects', {
        method: 'POST',
        user: 'bob',
        body: { name: "Bob's project", description: '', status: 'planning' },
      }),
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: 5 });
    expect(calls.map((call) => call.user)).toEqual(['bob', 'bob']);
    expect(oneLine(calls[1]?.sql ?? '')).toBe(
      'INSERT INTO projects (id, name, description, status, created_by, created_at, updated_at) ' +
        "VALUES (5, 'Bob''s project', NULL, 'planning', 'bob', " +
        "TIMESTAMP '2026-12-11 09:00:00.000', TIMESTAMP '2026-12-11 09:00:00.000')",
    );
  });

  it('answers 403 when Trino refuses the insert', async () => {
    fakeTrino((sql) =>
      sql.startsWith('SELECT')
        ? { columns: ['id'], data: [[5]] }
        : denied('Cannot insert into table postgresql.public.projects'),
    );

    const response = await POST(
      apiRequest('/api/projects', {
        method: 'POST',
        user: 'alice',
        body: { name: 'New', status: 'active' },
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: 'Permission denied: you may not create projects',
    });
  });

  it.each([
    [{ status: 'active' }, 'name is required'],
    [{ name: 'x', status: 'archived' }, 'status must be one of: active, planning, completed'],
    [{ name: 'x'.repeat(201), status: 'active' }, 'name is longer than 200 characters'],
    [{ name: 'x', status: 'active', description: 7 }, 'description must be text'],
    ['not json', 'The body is not JSON'],
    [[1], 'The body must be a JSON object'],
  ])('answers 400 for %j', async (body, message) => {
    const calls = fakeTrino(() => count(1));

    const response = await POST(apiRequest('/api/projects', { method: 'POST', user: 'bob', body }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: message });
    expect(calls).toEqual([]);
  });
});

describe('PUT /api/projects', () => {
  it('updates the project by id', async () => {
    const calls = fakeTrino(() => count(1));

    const response = await PUT(
      apiRequest('/api/projects', {
        method: 'PUT',
        user: 'bob',
        body: { id: 2, name: 'Mobile App', description: 'iOS', status: 'completed' },
      }),
    );

    expect(response.status).toBe(200);
    expect(oneLine(calls[0]?.sql ?? '')).toMatch(
      /^UPDATE projects SET name = 'Mobile App', description = 'iOS', status = 'completed', updated_at = TIMESTAMP '[^']+' WHERE id = 2$/,
    );
  });

  it('answers 404 when no row was updated', async () => {
    fakeTrino(() => count(0));

    const response = await PUT(
      apiRequest('/api/projects', {
        method: 'PUT',
        user: 'bob',
        body: { id: 99, name: 'x', status: 'active' },
      }),
    );

    expect(response.status).toBe(404);
  });

  it('answers 400 for an id that is not a positive integer', async () => {
    const response = await PUT(
      apiRequest('/api/projects', {
        method: 'PUT',
        user: 'bob',
        body: { id: '1 OR 1=1', name: 'x', status: 'active' },
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'id must be a positive integer' });
  });
});

describe('DELETE /api/projects', () => {
  it('deletes the project by id', async () => {
    const calls = fakeTrino(() => count(1));

    const response = await DELETE(
      apiRequest('/api/projects?id=3', { method: 'DELETE', user: 'admin' }),
    );

    expect(response.status).toBe(200);
    expect(calls.map(({ sql }) => sql)).toEqual(['DELETE FROM projects WHERE id = 3']);
  });

  it('answers 403 for an editor, whom Permit gives no DeleteFromTable', async () => {
    fakeTrino(() => denied('Cannot delete from table postgresql.public.projects'));

    const response = await DELETE(
      apiRequest('/api/projects?id=3', { method: 'DELETE', user: 'bob' }),
    );

    expect(response.status).toBe(403);
  });

  it('answers 404 when nothing was deleted, and 400 without an id', async () => {
    fakeTrino(() => count(0));

    expect(
      (await DELETE(apiRequest('/api/projects?id=9', { method: 'DELETE', user: 'admin' }))).status,
    ).toBe(404);
    expect(
      (await DELETE(apiRequest('/api/projects', { method: 'DELETE', user: 'admin' }))).status,
    ).toBe(400);
  });
});
