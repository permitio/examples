import { beforeEach, describe, expect, it } from 'vitest';
import { DELETE, PUT } from '@/app/api/notes/[id]/route';
import { GET, POST } from '@/app/api/notes/route';
import type { Note } from '@/lib/notes';
import { body, params, request, signedIn } from '#test/http';
import { permitApiError, permitFake } from '#test/permit-fake';

let alice: string;
let bob: string;

beforeEach(async () => {
  alice = await signedIn('alice', 'alice@example.com');
  bob = await signedIn('bob');
});

async function create(cookie: string, title = 'Groceries'): Promise<Note> {
  const response = await POST(
    request('/api/notes', { method: 'POST', cookie, body: { title, content: 'Milk' } }),
  );
  expect(response.status).toBe(201);
  return body<Note>(response);
}

describe('GET /api/notes', () => {
  it('lists the notes when Permit allows get on notes', async () => {
    const note = await create(alice);
    const response = await GET(request('/api/notes', { cookie: bob }));
    expect(response.status).toBe(200);
    expect(await body<Note[]>(response)).toContainEqual(note);
    expect(permitFake.check).toHaveBeenLastCalledWith('bob', 'get', {
      type: 'notes',
      tenant: 'default',
    });
  });

  it('answers 401 without a Hanko session', async () => {
    const response = await GET(request('/api/notes'));
    expect(response.status).toBe(401);
    expect(permitFake.check).not.toHaveBeenCalled();
  });

  it('answers 403 with the message the UI shows when Permit denies', async () => {
    permitFake.check.mockResolvedValue(false);
    const response = await GET(request('/api/notes', { cookie: alice }));
    expect(response.status).toBe(403);
    expect(await body(response)).toEqual({
      error: 'Forbidden',
      message: 'You are not allowed to access this resource.',
    });
  });

  it('answers 503 when the PDP fails', async () => {
    permitFake.check.mockRejectedValue(permitApiError(500));
    const response = await GET(request('/api/notes', { cookie: alice }));
    expect(response.status).toBe(503);
    expect(await body(response)).toMatchObject({ error: 'PdpUnavailable' });
  });
});

describe('POST /api/notes', () => {
  it('creates a note owned by the session user, not by the owner in the body', async () => {
    const response = await POST(
      request('/api/notes', {
        method: 'POST',
        cookie: alice,
        body: { title: 'Mine', content: 'Text', owner: 'bob' },
      }),
    );
    expect(response.status).toBe(201);
    expect(await body(response)).toMatchObject({
      title: 'Mine',
      content: 'Text',
      owner: 'alice',
      ownerEmail: 'alice@example.com',
    });
    expect(permitFake.check).toHaveBeenCalledWith('alice', 'post', {
      type: 'notes',
      tenant: 'default',
      attributes: { owner: 'alice' },
    });
  });

  it('answers 400 for a missing title, without asking Permit', async () => {
    const response = await POST(
      request('/api/notes', { method: 'POST', cookie: alice, body: { content: 'Text' } }),
    );
    expect(response.status).toBe(400);
    expect(await body(response)).toMatchObject({ message: 'A title is required.' });
    expect(permitFake.check).not.toHaveBeenCalled();
  });

  it('answers 400 for a body that is not JSON', async () => {
    const response = await POST(
      request('/api/notes', { method: 'POST', cookie: alice, body: 'not json' }),
    );
    expect(response.status).toBe(400);
  });

  it('stores nothing when Permit denies', async () => {
    permitFake.check.mockImplementation(async (_user, action) => action !== 'post');
    const response = await POST(
      request('/api/notes', { method: 'POST', cookie: alice, body: { title: 'X', content: 'Y' } }),
    );
    expect(response.status).toBe(403);
    const list = await body<Note[]>(await GET(request('/api/notes', { cookie: alice })));
    expect(list.map((note) => note.title)).not.toContain('X');
  });
});

describe('PUT /api/notes/[id]', () => {
  it("asks Permit with the stored owner and changes the note's title and text", async () => {
    const note = await create(alice);
    const response = await PUT(
      request(`/api/notes/${note.id}`, {
        method: 'PUT',
        cookie: bob,
        body: { title: 'Changed', content: 'New', owner: 'bob' },
      }),
      params({ id: note.id }),
    );
    expect(response.status).toBe(200);
    expect(await body(response)).toMatchObject({
      title: 'Changed',
      content: 'New',
      owner: 'alice',
    });
    expect(permitFake.check).toHaveBeenLastCalledWith('bob', 'put', {
      type: 'notes',
      tenant: 'default',
      key: note.id,
      attributes: { owner: 'alice' },
    });
  });

  it('keeps the note when Permit denies', async () => {
    const note = await create(alice);
    permitFake.check.mockResolvedValue(false);
    const response = await PUT(
      request(`/api/notes/${note.id}`, {
        method: 'PUT',
        cookie: bob,
        body: { title: 'Changed', content: 'New' },
      }),
      params({ id: note.id }),
    );
    expect(response.status).toBe(403);
    permitFake.check.mockResolvedValue(true);
    const list = await body<Note[]>(await GET(request('/api/notes', { cookie: alice })));
    expect(list.find((n) => n.id === note.id)?.title).toBe('Groceries');
  });

  it('answers 404 for a note that does not exist', async () => {
    const response = await PUT(
      request('/api/notes/missing', {
        method: 'PUT',
        cookie: alice,
        body: { title: 'A', content: 'B' },
      }),
      params({ id: 'missing' }),
    );
    expect(response.status).toBe(404);
  });

  it('answers 401 without a Hanko session', async () => {
    const note = await create(alice);
    const response = await PUT(
      request(`/api/notes/${note.id}`, { method: 'PUT', body: { title: 'A', content: 'B' } }),
      params({ id: note.id }),
    );
    expect(response.status).toBe(401);
  });
});

describe('DELETE /api/notes/[id]', () => {
  it('deletes the note when Permit allows delete on it', async () => {
    const note = await create(alice);
    const response = await DELETE(
      request(`/api/notes/${note.id}`, { method: 'DELETE', cookie: alice }),
      params({ id: note.id }),
    );
    expect(response.status).toBe(204);
    expect(permitFake.check).toHaveBeenLastCalledWith('alice', 'delete', {
      type: 'notes',
      tenant: 'default',
      key: note.id,
      attributes: { owner: 'alice' },
    });
    const list = await body<Note[]>(await GET(request('/api/notes', { cookie: alice })));
    expect(list.map((n) => n.id)).not.toContain(note.id);
  });

  it("answers 403 and keeps the note when Permit denies another user's delete", async () => {
    const note = await create(alice);
    permitFake.check.mockImplementation(
      async (user, action) => !(user === 'bob' && action === 'delete'),
    );
    const response = await DELETE(
      request(`/api/notes/${note.id}`, { method: 'DELETE', cookie: bob }),
      params({ id: note.id }),
    );
    expect(response.status).toBe(403);
    const list = await body<Note[]>(await GET(request('/api/notes', { cookie: alice })));
    expect(list.map((n) => n.id)).toContain(note.id);
  });

  it('answers 404 for a note that does not exist', async () => {
    const response = await DELETE(
      request('/api/notes/missing', { method: 'DELETE', cookie: alice }),
      params({ id: 'missing' }),
    );
    expect(response.status).toBe(404);
  });
});
