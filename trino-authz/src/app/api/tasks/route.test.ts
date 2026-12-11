import { afterEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET, POST, PUT } from '@/app/api/tasks/route';
import { count, denied, fakeTrino, maskedWrite, oneLine } from '@/test/fake-trino';
import { apiRequest } from '@/test/http';

afterEach(() => {
  vi.unstubAllGlobals();
});

const taskColumns = [
  'id',
  'project_id',
  'title',
  'description',
  'status',
  'priority',
  'assigned_to',
  'created_by',
];

describe('GET /api/tasks', () => {
  it('maps the rows to camelCase tasks', async () => {
    fakeTrino(() => ({
      columns: taskColumns,
      data: [
        [2, 1, 'Implement navigation', 'Build the ...', 'in_progress', 'high', 'bob', 'admin'],
      ],
    }));

    const response = await GET(apiRequest('/api/tasks', { user: 'alice' }));

    expect(await response.json()).toEqual([
      {
        id: 2,
        projectId: 1,
        title: 'Implement navigation',
        description: 'Build the ...',
        status: 'in_progress',
        priority: 'high',
        assignedTo: 'bob',
        createdBy: 'admin',
      },
    ]);
  });

  it('answers 403 when Trino denies the query', async () => {
    fakeTrino(() => denied('Cannot execute query'));

    expect((await GET(apiRequest('/api/tasks', { user: 'dave' }))).status).toBe(403);
  });
});

describe('POST /api/tasks', () => {
  it('inserts the task into the given project', async () => {
    const calls = fakeTrino((sql) =>
      sql.startsWith('SELECT') ? { columns: ['id'], data: [[8]] } : count(1),
    );

    const response = await POST(
      apiRequest('/api/tasks', {
        method: 'POST',
        user: 'bob',
        body: {
          projectId: 2,
          title: 'Write tests',
          description: 'Route tests',
          status: 'todo',
          priority: 'high',
          assignedTo: 'alice',
        },
      }),
    );

    expect(response.status).toBe(201);
    expect(oneLine(calls[1]?.sql ?? '')).toMatch(
      /^INSERT INTO tasks .* VALUES \(8, 2, 'Write tests', 'Route tests', 'todo', 'high', 'alice', 'bob', TIMESTAMP '[^']+', TIMESTAMP '[^']+'\)$/,
    );
  });

  it('answers 400 without a valid projectId or priority', async () => {
    const missingProject = await POST(
      apiRequest('/api/tasks', {
        method: 'POST',
        user: 'bob',
        body: { title: 't', status: 'todo', priority: 'low' },
      }),
    );
    const badPriority = await POST(
      apiRequest('/api/tasks', {
        method: 'POST',
        user: 'bob',
        body: { projectId: 1, title: 't', status: 'todo', priority: 'p0' },
      }),
    );

    expect(await missingProject.json()).toEqual({ error: 'projectId must be a positive integer' });
    expect(badPriority.status).toBe(400);
  });
});

describe('PUT and DELETE /api/tasks', () => {
  it('updates a task, and answers 404 for a missing one', async () => {
    let rows = 1;
    fakeTrino(() => count(rows));
    const body = { id: 4, title: 't', status: 'done', priority: 'low', assignedTo: '' };

    const updated = await PUT(apiRequest('/api/tasks', { method: 'PUT', user: 'bob', body }));
    rows = 0;
    const missing = await PUT(apiRequest('/api/tasks', { method: 'PUT', user: 'bob', body }));

    expect(updated.status).toBe(200);
    expect(missing.status).toBe(404);
  });

  it('answers 403 when Trino refuses a delete from a table it masks for the user', async () => {
    fakeTrino(() => maskedWrite('Delete from table with column mask'));

    const response = await DELETE(
      apiRequest('/api/tasks?id=1', { method: 'DELETE', user: 'alice' }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: 'Permission denied: you may not delete tasks',
    });
  });

  it('answers 403 when Trino refuses the delete', async () => {
    fakeTrino(() => denied('Cannot delete from table postgresql.public.tasks'));

    const response = await DELETE(apiRequest('/api/tasks?id=4', { method: 'DELETE', user: 'bob' }));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: 'Permission denied: you may not delete tasks',
    });
  });
});
