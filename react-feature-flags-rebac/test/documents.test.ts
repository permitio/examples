import { describe, expect, it } from 'vitest';
import { useTestServer } from '#test/server';

const server = useTestServer();

describe('GET /api/documents/:id', () => {
  it.each([
    ['admin@example.com', 'budget_report', 200],
    ['lisa@example.com', 'budget_report', 200],
    ['emma@example.com', 'budget_report', 403],
    ['emma@example.com', 'salary_report', 200],
    ['john@example.com', 'salary_report', 403],
  ])('%s reading %s answers %i', async (user, id, expected) => {
    const { status } = await server.request('GET', `/api/documents/${id}`, { user });
    expect(status).toBe(expected);
  });

  it('asks about read on the Document instance, not its category', async () => {
    await server.request('GET', '/api/documents/salary_report', { user: 'emma@example.com' });
    expect(server.permit.check).toHaveBeenCalledWith(
      'emma@example.com',
      'read',
      'Document:salary_report',
    );
  });

  it('answers 404 for a document that does not exist', async () => {
    const { status, body } = await server.request('GET', '/api/documents/nope', {
      user: 'admin@example.com',
    });
    expect(status).toBe(404);
    expect(body).toEqual({ error: 'Document not found' });
  });
});

describe('PUT /api/documents/:id', () => {
  it('lets a category editor edit a document in it', async () => {
    const { status, body } = await server.request('PUT', '/api/documents/budget_report', {
      user: 'lisa@example.com',
      body: { name: 'Budget 2025', content: 'New numbers' },
    });
    expect(status).toBe(200);
    expect(body).toEqual({
      id: 'budget_report',
      categoryId: 'finance',
      name: 'Budget 2025',
      content: 'New numbers',
    });
  });

  it('answers 403 to a viewer, and changes nothing', async () => {
    const { status } = await server.request('PUT', '/api/documents/salary_report', {
      user: 'emma@example.com',
      body: { content: 'changed' },
    });
    expect(status).toBe(403);
    expect(server.store.document('salary_report')?.content).toBe(
      'Salary information for every team.',
    );
  });

  it('keeps the id and the category whatever the body says', async () => {
    const { body } = await server.request('PUT', '/api/documents/budget_report', {
      user: 'lisa@example.com',
      body: { content: 'moved?', categoryId: 'hr', id: 'other' },
    });
    expect(body).toEqual(expect.objectContaining({ id: 'budget_report', categoryId: 'finance' }));
  });

  it('answers 400 to a body with nothing to change', async () => {
    const { status } = await server.request('PUT', '/api/documents/budget_report', {
      user: 'lisa@example.com',
      body: { categoryId: 'hr' },
    });
    expect(status).toBe(400);
  });

  it('answers 400 to a body that is not JSON', async () => {
    const { status, body } = await server.request('PUT', '/api/documents/budget_report', {
      user: 'lisa@example.com',
      rawBody: '{not json',
    });
    expect(status).toBe(400);
    expect(body).toEqual({ error: 'The request body is not valid JSON.' });
  });
});

describe('unknown API routes', () => {
  it('answer 404 as JSON', async () => {
    const { status, body } = await server.request('DELETE', '/api/documents/budget_report', {
      user: 'admin@example.com',
    });
    expect(status).toBe(404);
    expect(body).toEqual({ error: 'No API route DELETE /documents/budget_report' });
  });
});
