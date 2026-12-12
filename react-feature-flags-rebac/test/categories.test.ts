import { describe, expect, it, vi } from 'vitest';
import { apiError } from '#test/fake-permit';
import { useTestServer } from '#test/server';

const server = useTestServer();

const ADMIN = 'admin@example.com';
const LISA = 'lisa@example.com';
const EMMA = 'emma@example.com';
const JOHN = 'john@example.com';

describe('GET /api/categories', () => {
  it.each([
    [ADMIN, ['finance', 'hr']],
    [LISA, ['finance']],
    [EMMA, ['hr']],
    [JOHN, []],
  ])('lists only the categories %s may list documents in', async (user, ids) => {
    const { status, body } = await server.request('GET', '/api/categories', { user });
    expect(status).toBe(200);
    expect((body as Array<{ id: string }>).map(({ id }) => id)).toEqual(ids);
  });

  it('counts the documents in each category', async () => {
    const { body } = await server.request('GET', '/api/categories', { user: ADMIN });
    expect(body).toEqual([
      { id: 'finance', name: 'Finance Documents', documentCount: 2 },
      { id: 'hr', name: 'HR Documents', documentCount: 1 },
    ]);
  });

  it('asks the PDP about list-documents on each category instance', async () => {
    await server.request('GET', '/api/categories', { user: EMMA });
    expect(server.permit.check).toHaveBeenCalledWith(EMMA, 'list-documents', 'Category:finance');
    expect(server.permit.check).toHaveBeenCalledWith(EMMA, 'list-documents', 'Category:hr');
  });

  it('answers 400 without a user-id header', async () => {
    const { status, body } = await server.request('GET', '/api/categories');
    expect(status).toBe(400);
    expect(body).toEqual({ error: expect.stringContaining('user-id header') });
  });

  it('answers 502, not an empty list, when the PDP cannot be reached', async () => {
    server.permit.check.mockRejectedValue(new Error('connect ECONNREFUSED'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { status, body } = await server.request('GET', '/api/categories', { user: ADMIN });
    expect(status).toBe(502);
    expect(body).toEqual({
      error: expect.stringContaining('Permit could not check list-documents'),
    });
  });
});

describe('GET /api/categories/:id/documents', () => {
  it('lists the documents for a user with a role on the category', async () => {
    const { status, body } = await server.request('GET', '/api/categories/hr/documents', {
      user: EMMA,
    });
    expect(status).toBe(200);
    expect(body).toEqual([expect.objectContaining({ id: 'salary_report', categoryId: 'hr' })]);
  });

  it('answers 403 to a user without a role on the category', async () => {
    const { status, body } = await server.request('GET', '/api/categories/finance/documents', {
      user: EMMA,
    });
    expect(status).toBe(403);
    expect(body).toEqual({ error: 'Not authorized to view documents in this category' });
  });

  it('answers 404 for a category that does not exist', async () => {
    const { status } = await server.request('GET', '/api/categories/legal/documents', {
      user: ADMIN,
    });
    expect(status).toBe(404);
  });
});

describe('POST /api/categories/:id/documents', () => {
  const newDocument = { name: 'Q3 plan', content: 'Targets for Q3.' };

  it('creates the Document instance and its parent tuple, then the document', async () => {
    const { status, body } = await server.request('POST', '/api/categories/finance/documents', {
      user: LISA,
      body: newDocument,
    });
    expect(status).toBe(201);
    const created = body as { id: string };
    expect(created).toEqual({
      id: expect.stringMatching(/^q3_plan_[0-9a-f]{6}$/),
      categoryId: 'finance',
      ...newDocument,
    });
    expect(server.permit.api.resourceInstances.create).toHaveBeenCalledWith({
      resource: 'Document',
      key: created.id,
      tenant: 'default',
    });
    expect(server.permit.api.relationshipTuples.create).toHaveBeenCalledWith({
      subject: 'Category:finance',
      relation: 'parent',
      object: `Document:${created.id}`,
      tenant: 'default',
    });
    expect(server.store.documentsIn('finance')).toHaveLength(3);
  });

  it('gives the new document the roles of its category', async () => {
    const { body } = await server.request('POST', '/api/categories/finance/documents', {
      user: ADMIN,
      body: newDocument,
    });
    const { id } = body as { id: string };
    const read = (user: string) => server.request('GET', `/api/documents/${id}`, { user });
    expect((await read(LISA)).status).toBe(200);
    expect((await read(EMMA)).status).toBe(403);
  });

  it('answers 403 to a viewer, and writes nothing', async () => {
    const { status } = await server.request('POST', '/api/categories/hr/documents', {
      user: EMMA,
      body: newDocument,
    });
    expect(status).toBe(403);
    expect(server.permit.api.resourceInstances.create).not.toHaveBeenCalled();
    expect(server.store.documentsIn('hr')).toHaveLength(1);
  });

  it.each([
    [{ name: '', content: 'x' }, 'name needs'],
    [{ name: 'x'.repeat(81), content: 'x' }, 'name needs'],
    [{ name: 'ok', content: 42 }, 'content must be text'],
    [{ name: 'ok', content: 'x'.repeat(5001) }, 'content must be text'],
    [['not', 'an', 'object'], 'JSON object'],
  ])('answers 400 to %j', async (body, message) => {
    const { status, body: answer } = await server.request(
      'POST',
      '/api/categories/finance/documents',
      { user: LISA, body },
    );
    expect(status).toBe(400);
    expect(answer).toEqual({ error: expect.stringContaining(message) });
  });

  it('answers 502 when Permit refuses the write, and keeps no document', async () => {
    server.permit.api.relationshipTuples.create.mockRejectedValue(apiError(422));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { status, body } = await server.request('POST', '/api/categories/finance/documents', {
      user: LISA,
      body: newDocument,
    });
    expect(status).toBe(502);
    expect(body).toEqual({ error: expect.stringContaining('make Category:finance the parent') });
    expect(server.store.documentsIn('finance')).toHaveLength(2);
  });

  it('answers 504 when the PDP does not see the new relationship in time', async () => {
    server.permit.synced = false;
    const { status, body } = await server.request('POST', '/api/categories/finance/documents', {
      user: LISA,
      body: newDocument,
    });
    expect(status).toBe(504);
    expect(body).toEqual({ error: expect.stringContaining('the PDP did not allow read') });
    expect(server.store.documentsIn('finance')).toHaveLength(2);
  });
});

describe('POST /api/categories/:id/members', () => {
  it('assigns the role on the category instance, and the user gets access', async () => {
    const { status, body } = await server.request('POST', '/api/categories/finance/members', {
      user: ADMIN,
      body: { userId: JOHN, role: 'editor' },
    });
    expect(status).toBe(200);
    expect(body).toEqual({ message: 'john@example.com is now Editor of finance.' });
    expect(server.permit.api.roleAssignments.assign).toHaveBeenCalledWith({
      user: JOHN,
      role: 'Editor',
      tenant: 'default',
      resource_instance: 'Category:finance',
    });
    const docs = await server.request('GET', '/api/categories/finance/documents', { user: JOHN });
    expect(docs.status).toBe(200);
    const edit = await server.request('PUT', '/api/documents/budget_report', {
      user: JOHN,
      body: { content: 'Edited by John' },
    });
    expect(edit.status).toBe(200);
  });

  it('answers 403 to an editor: only a Category#Admin manages members', async () => {
    const { status } = await server.request('POST', '/api/categories/finance/members', {
      user: LISA,
      body: { userId: JOHN, role: 'Admin' },
    });
    expect(status).toBe(403);
    expect(server.permit.api.roleAssignments.assign).not.toHaveBeenCalled();
  });

  it.each([
    [{ userId: JOHN, role: 'Owner' }, 'role must be one of Admin, Editor, Viewer'],
    [{ userId: 'mallory@example.com', role: 'Viewer' }, 'not one of the demo users'],
    [{ userId: 'bad key!', role: 'Viewer' }, 'invalid userId'],
    [{ role: 'Viewer' }, 'invalid userId'],
  ])('answers 400 to %j', async (body, message) => {
    const { status, body: answer } = await server.request(
      'POST',
      '/api/categories/finance/members',
      { user: ADMIN, body },
    );
    expect(status).toBe(400);
    expect(answer).toEqual({ error: expect.stringContaining(message) });
  });

  it('treats a 409 (role already assigned) as done', async () => {
    server.permit.api.roleAssignments.assign.mockRejectedValue(apiError(409));
    const { status } = await server.request('POST', '/api/categories/finance/members', {
      user: ADMIN,
      body: { userId: LISA, role: 'Editor' },
    });
    expect(status).toBe(200);
  });

  it('answers 502 when Permit refuses the role assignment', async () => {
    server.permit.api.roleAssignments.assign.mockRejectedValue(apiError(500));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { status, body } = await server.request('POST', '/api/categories/finance/members', {
      user: ADMIN,
      body: { userId: JOHN, role: 'Viewer' },
    });
    expect(status).toBe(502);
    expect(body).toEqual({
      error: 'Permit could not assign Viewer on Category:finance to john@example.com.',
    });
  });
});
