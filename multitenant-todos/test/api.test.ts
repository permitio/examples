import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '#src/app';
import type { Authenticator, Profile } from '#src/auth';
import { FIRST_LIST_TITLE } from '#src/authentication';
import { Store } from '#src/store';
import { createFakePermit } from '#test/fake-permit';

/** Three Auth0 users. Each one's access token is `token-<name>`. Mallory's email is unverified. */
const PEOPLE: Record<string, Profile & { sub: string }> = {
  alice: {
    sub: 'auth0|alice',
    email: 'alice@example.com',
    emailVerified: true,
    firstName: 'Alice',
    lastName: 'Admin',
  },
  bob: {
    sub: 'auth0|bob',
    email: 'bob@example.com',
    emailVerified: true,
    firstName: 'Bob',
    lastName: null,
  },
  mallory: {
    sub: 'auth0|mallory',
    email: 'mallory@example.com',
    emailVerified: false,
    firstName: null,
    lastName: null,
  },
};

function fail(): never {
  throw new Error('missing person');
}

function person(token: string) {
  const found = PEOPLE[token.replace(/^token-/, '')];
  if (found === undefined) throw new Error('bad token');
  return found;
}

const AUTH_CONFIG = {
  baseUrl: 'https://example.us.auth0.com',
  domain: 'example.us.auth0.com',
  clientId: 'client-id',
  audience: 'https://todos.example.com',
};

let store: Store;
let fake: ReturnType<typeof createFakePermit>;
let auth: Authenticator & { profileCalls: number };
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  store = new Store(':memory:');
  fake = createFakePermit();
  auth = {
    profileCalls: 0,
    async verify(token) {
      return person(token).sub;
    },
    async profile(token) {
      auth.profileCalls += 1;
      const { sub: _sub, ...profile } = person(token);
      return profile;
    },
  };
  app = createApp({
    auth,
    authConfig: AUTH_CONFIG,
    store,
    permit: fake.permit,
    clientDir: '/nope',
  });
});

afterEach(() => store.close());

const as = (name: string) => ({ Authorization: `Bearer token-${name}` });

async function listsOf(name: string): Promise<{ id: string; title: string; roles: string[] }[]> {
  const res = await request(app).get('/api/v1/boards').set(as(name)).expect(200);
  return res.body;
}

async function firstListOf(name: string): Promise<string> {
  const [list] = await listsOf(name);
  if (list === undefined) throw new Error(`${name} has no list`);
  return list.id;
}

describe('without sign-in', () => {
  it('answers the health check and the public Auth0 settings', async () => {
    await request(app).get('/healthcheck').expect(200, { status: 'ok' });
    const res = await request(app).get('/api/config').expect(200);
    expect(res.body).toEqual({
      auth0: {
        domain: 'example.us.auth0.com',
        clientId: 'client-id',
        audience: 'https://todos.example.com',
      },
    });
  });

  it('answers 401 without a token or with a bad one', async () => {
    await request(app).get('/api/v1/boards').expect(401);
    await request(app).get('/api/v1/boards').set('Authorization', 'Basic abc').expect(401);
    const res = await request(app).get('/api/v1/boards').set(as('eve')).expect(401);
    expect(res.body.error).toBe('The access token is not valid');
  });

  it('answers 404 for an unknown API route', async () => {
    await request(app).get('/api/nope').expect(404);
  });
});

describe('onboarding', () => {
  it('gives a new user a first list in its own tenant, with them as admin', async () => {
    const lists = await listsOf('alice');
    expect(lists).toEqual([{ id: expect.any(String), title: FIRST_LIST_TITLE, roles: ['admin'] }]);
    const id = lists[0]?.id ?? '';
    expect(fake.model.users.get('auth0|alice')).toMatchObject({
      key: 'auth0|alice',
      email: 'alice@example.com',
      first_name: 'Alice',
      last_name: 'Admin',
    });
    expect(fake.model.tenants.get(id)).toBe(FIRST_LIST_TITLE);
    expect(fake.model.rolesOf('auth0|alice', id)).toEqual(['admin']);
    const me = await request(app).get('/api/v1/users/me').set(as('alice')).expect(200);
    expect(me.body).toMatchObject({ key: 'auth0|alice', email: 'alice@example.com' });
  });

  it('onboards once when the first requests arrive together', async () => {
    await Promise.all([listsOf('alice'), listsOf('alice'), listsOf('alice')]);
    expect(fake.model.tenants.size).toBe(1);
    expect(auth.profileCalls).toBe(1);
    await listsOf('alice');
    expect(auth.profileCalls).toBe(1);
  });

  it('answers 502 and onboards on the next request when Auth0 does not answer', async () => {
    auth.profile = async () => {
      throw new Error('timeout');
    };
    const res = await request(app).get('/api/v1/boards').set(as('alice')).expect(502);
    expect(res.body.error).toContain('Could not read your profile from Auth0');
    expect(fake.model.tenants.size).toBe(0);
    auth.profile = async () => PEOPLE['alice'] ?? fail();
    expect(await listsOf('alice')).toHaveLength(1);
  });
});

describe('tasks', () => {
  it('lets the admin add, tick, rename and delete tasks', async () => {
    const list = await firstListOf('alice');
    const tasks = `/api/v1/boards/${list}/tasks`;
    const created = await request(app).post(tasks).set(as('alice')).send({ title: ' Milk ' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ title: 'Milk', checked: false, boardId: list });
    const id = created.body.id as string;
    await request(app).put(`${tasks}/${id}`).set(as('alice')).send({ checked: true }).expect(200);
    await request(app)
      .put(`${tasks}/${id}`)
      .set(as('alice'))
      .send({ title: 'Oat milk' })
      .expect(200);
    const listed = await request(app).get(tasks).set(as('alice')).expect(200);
    expect(listed.body).toEqual([{ id, boardId: list, title: 'Oat milk', checked: true }]);
    await request(app).delete(`${tasks}/${id}`).set(as('alice')).expect(204);
    await request(app).delete(`${tasks}/${id}`).set(as('alice')).expect(404);
    expect((await request(app).get(tasks).set(as('alice'))).body).toEqual([]);
  });

  it('checks the tenant of the list in the path', async () => {
    const list = await firstListOf('alice');
    await request(app).get(`/api/v1/boards/${list}/tasks`).set(as('alice')).expect(200);
    expect(fake.permit.check).toHaveBeenLastCalledWith('auth0|alice', 'read', {
      type: 'task',
      tenant: list,
    });
  });

  it("won't change a task of another list through a list the user may change", async () => {
    const listA = await firstListOf('alice');
    const listB = (await request(app).post('/api/v1/boards').set(as('alice')).send({ title: 'B' }))
      .body.id as string;
    const task = await request(app)
      .post(`/api/v1/boards/${listB}/tasks`)
      .set(as('alice'))
      .send({ title: 'in B' });
    const id = task.body.id as string;
    await request(app)
      .put(`/api/v1/boards/${listA}/tasks/${id}`)
      .set(as('alice'))
      .send({ checked: true })
      .expect(404);
    await request(app).delete(`/api/v1/boards/${listA}/tasks/${id}`).set(as('alice')).expect(404);
    expect(store.getTasks(listB)).toEqual([{ id, boardId: listB, title: 'in B', checked: false }]);
  });

  it('refuses bad input', async () => {
    const list = await firstListOf('alice');
    const tasks = `/api/v1/boards/${list}/tasks`;
    await request(app).post(tasks).set(as('alice')).send({}).expect(422);
    await request(app).post(tasks).set(as('alice')).send({ title: '   ' }).expect(422);
    await request(app)
      .post(tasks)
      .set(as('alice'))
      .send({ title: 'x'.repeat(201) })
      .expect(422);
    const id = (await request(app).post(tasks).set(as('alice')).send({ title: 'ok' })).body.id;
    await request(app).put(`${tasks}/${id}`).set(as('alice')).send({ checked: 'yes' }).expect(422);
    await request(app)
      .post(tasks)
      .set(as('alice'))
      .set('Content-Type', 'application/json')
      .send('{"title":')
      .expect(400);
    await request(app).get('/api/v1/boards/not-a-uuid/tasks').set(as('alice')).expect(404);
  });
});

describe('tenant isolation', () => {
  it('denies every action on a list where the user has no role', async () => {
    const list = await firstListOf('alice');
    await listsOf('bob');
    const tasks = `/api/v1/boards/${list}/tasks`;
    const denied = await request(app).get(tasks).set(as('bob')).expect(403);
    expect(denied.body.error).toBe('Forbidden: Permit denied task:read on this list');
    await request(app).post(tasks).set(as('bob')).send({ title: 'x' }).expect(403);
    await request(app)
      .put(`/api/v1/boards/${list}`)
      .set(as('bob'))
      .send({ title: 'x' })
      .expect(403);
    await request(app).delete(`/api/v1/boards/${list}`).set(as('bob')).expect(403);
    await request(app)
      .post(`/api/v1/boards/${list}/members`)
      .set(as('bob'))
      .send({ email: 'bob@example.com', role: 'admin' })
      .expect(403);
    expect((await listsOf('bob')).map((l) => l.id)).not.toContain(list);
  });

  it('answers 403, not 404, for a list that does not exist', async () => {
    await listsOf('alice');
    const missing = '00000000-0000-4000-8000-000000000000';
    await request(app).get(`/api/v1/boards/${missing}/tasks`).set(as('alice')).expect(403);
  });
});

describe('lists', () => {
  it('creates, renames and deletes a list, with its tenant', async () => {
    const created = await request(app)
      .post('/api/v1/boards')
      .set(as('alice'))
      .send({ title: 'Groceries' })
      .expect(201);
    const id = created.body.id as string;
    expect(created.body.roles).toEqual(['admin']);
    expect(fake.model.rolesOf('auth0|alice', id)).toEqual(['admin']);
    await request(app)
      .put(`/api/v1/boards/${id}`)
      .set(as('alice'))
      .send({ title: 'Food' })
      .expect(200);
    expect(fake.model.tenants.get(id)).toBe('Food');
    expect((await listsOf('alice')).map((l) => l.title)).toEqual([FIRST_LIST_TITLE, 'Food']);
    await request(app).post(`/api/v1/boards/${id}/tasks`).set(as('alice')).send({ title: 't' });
    await request(app).delete(`/api/v1/boards/${id}`).set(as('alice')).expect(204);
    expect(fake.model.tenants.has(id)).toBe(false);
    expect(store.getBoard(id)).toBeUndefined();
    expect(store.getTasks(id)).toEqual([]);
  });

  it('removes the list again when Permit refuses its tenant', async () => {
    await listsOf('alice');
    fake.permit.api.tenants.create.mockRejectedValueOnce(new Error('Permit is down'));
    const res = await request(app).post('/api/v1/boards').set(as('alice')).send({ title: 'X' });
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('Permit did not answer; see the server log');
    expect((await listsOf('alice')).map((l) => l.title)).toEqual([FIRST_LIST_TITLE]);
  });

  it('answers 502 when the PDP does not answer a check', async () => {
    const list = await firstListOf('alice');
    fake.permit.check.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await request(app).get(`/api/v1/boards/${list}/tasks`).set(as('alice')).expect(502);
  });
});

describe('sharing', () => {
  async function share(list: string, email: string, role: string) {
    return request(app)
      .post(`/api/v1/boards/${list}/members`)
      .set(as('alice'))
      .send({ email, role });
  }

  it('gives a viewer read access to that one list, and nothing more', async () => {
    const list = await firstListOf('alice');
    await request(app)
      .post(`/api/v1/boards/${list}/tasks`)
      .set(as('alice'))
      .send({ title: 'Milk' });
    const bobsOwn = await firstListOf('bob');
    const res = await share(list, 'BOB@example.com', 'viewer');
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ email: 'bob@example.com', role: 'viewer' });

    const bobs = await listsOf('bob');
    // Oldest first: Alice's list was made before Bob signed in.
    expect(bobs.map((l) => [l.id, l.roles])).toEqual([
      [list, ['viewer']],
      [bobsOwn, ['admin']],
    ]);
    const tasks = await request(app).get(`/api/v1/boards/${list}/tasks`).set(as('bob')).expect(200);
    expect(tasks.body.map((t: { title: string }) => t.title)).toEqual(['Milk']);
    const denied = await request(app)
      .post(`/api/v1/boards/${list}/tasks`)
      .set(as('bob'))
      .send({ title: 'Cake' })
      .expect(403);
    expect(denied.body.error).toBe('Forbidden: Permit denied task:create on this list');
    await request(app)
      .put(`/api/v1/boards/${list}`)
      .set(as('bob'))
      .send({ title: 'x' })
      .expect(403);
    // Alice's role in Bob's own list is unchanged: none.
    await request(app).get(`/api/v1/boards/${bobsOwn}/tasks`).set(as('alice')).expect(403);
  });

  it('lets a shared admin change the list', async () => {
    const list = await firstListOf('alice');
    await listsOf('bob');
    await share(list, 'bob@example.com', 'admin').then((r) => expect(r.status).toBe(201));
    await share(list, 'bob@example.com', 'admin').then((r) => expect(r.status).toBe(201));
    await request(app)
      .post(`/api/v1/boards/${list}/tasks`)
      .set(as('bob'))
      .send({ title: 'x' })
      .expect(201);
  });

  it('shares only with verified emails of users who signed in', async () => {
    const list = await firstListOf('alice');
    await listsOf('mallory');
    expect((await share(list, 'mallory@example.com', 'viewer')).status).toBe(404);
    expect((await share(list, 'nobody@example.com', 'viewer')).status).toBe(404);
    expect((await share(list, 'bob@example.com', 'owner')).status).toBe(422);
    expect((await share(list, '', 'viewer')).status).toBe(422);
  });

  it('takes every role in the tenant away when the list is deleted', async () => {
    const list = await firstListOf('alice');
    await listsOf('bob');
    await share(list, 'bob@example.com', 'viewer');
    await request(app).delete(`/api/v1/boards/${list}`).set(as('alice')).expect(204);
    expect(fake.model.assignments.filter((a) => a.tenant === list)).toEqual([]);
    expect((await listsOf('bob')).map((l) => l.id)).not.toContain(list);
  });
});
