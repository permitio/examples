import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, permit, store } from '#test/fakes';
import { ALICE, apiEvent, bodyOf, context } from '#test/events';

vi.mock('#src/lib/db', async () => (await import('#test/fakes')).db);
vi.mock('#src/init_permit', async () => ({ permit: (await import('#test/fakes')).permit }));

const SECRET = 'unit-test-secret-at-least-32-characters';
vi.stubEnv('JWT_SECRET', SECRET);

const { handler: register } = await import('#src/auth/register');
const { handler: login } = await import('#src/auth/login');
const { createfolder } = await import('#src/handlers/createfolder');
const { createDocument } = await import('#src/handlers/createdocument');
const { getDocument } = await import('#src/handlers/getdocument');

const REGISTRATION = {
  email: 'Alice@Example.com',
  password: 'correct-horse-battery',
  department: 'Engineering',
  classification: 'Admin',
};

beforeEach(() => {
  store.reset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('register', () => {
  it('stores the user with a bcrypt hash and syncs the attributes to Permit', async () => {
    const result = await register(apiEvent({ body: REGISTRATION }));
    expect(result.statusCode).toBe(201);
    const user = store.users.get('alice@example.com');
    expect(user).toMatchObject({ department: 'Engineering', classification: 'Admin' });
    expect(await bcrypt.compare('correct-horse-battery', user?.password ?? '')).toBe(true);
    expect(permit.api.users.sync).toHaveBeenCalledWith({
      key: 'alice@example.com',
      email: 'alice@example.com',
      attributes: { department: 'Engineering', classification: 'Admin' },
    });
  });

  it('defaults the classification to regular', async () => {
    const { classification: _omitted, ...body } = REGISTRATION;
    expect((await register(apiEvent({ body }))).statusCode).toBe(201);
    expect(store.users.get('alice@example.com')?.classification).toBe('regular');
  });

  it.each([
    ['no body', undefined],
    ['a body that is not JSON', '{not json'],
    ['a JSON array', '[]'],
    ['a bad email', { ...REGISTRATION, email: 'alice' }],
    ['a short password', { ...REGISTRATION, password: 'short' }],
    ['no department', { ...REGISTRATION, department: '  ' }],
    ['a classification that is not a string', { ...REGISTRATION, classification: 7 }],
  ])('answers 400 to %s', async (_case, body) => {
    expect((await register(apiEvent({ body }))).statusCode).toBe(400);
    expect(db.createUser).not.toHaveBeenCalled();
  });

  it('refuses an email that is already registered, without touching Permit', async () => {
    await register(apiEvent({ body: REGISTRATION }));
    permit.api.users.sync.mockClear();
    const again = await register(apiEvent({ body: { ...REGISTRATION, department: 'QA' } }));
    expect(again.statusCode).toBe(409);
    expect(permit.api.users.sync).not.toHaveBeenCalled();
    expect(store.users.get('alice@example.com')?.department).toBe('Engineering');
  });

  it('removes the user again when Permit rejects the sync', async () => {
    permit.api.users.sync.mockRejectedValueOnce(new Error('Permit is down'));
    const result = await register(apiEvent({ body: REGISTRATION }));
    expect(result.statusCode).toBe(500);
    expect(store.users.has('alice@example.com')).toBe(false);
  });
});

describe('login', () => {
  beforeEach(async () => {
    await register(apiEvent({ body: REGISTRATION }));
  });

  it('returns a token signed with JWT_SECRET that carries the attributes', async () => {
    const result = await login(
      apiEvent({ body: { email: 'alice@example.com', password: 'correct-horse-battery' } }),
    );
    expect(result.statusCode).toBe(200);
    const { token } = /** @type {{ token: string }} */ (bodyOf(result));
    expect(jwt.verify(token, SECRET, { algorithms: ['HS256'] })).toMatchObject({
      sub: 'alice@example.com',
      department: 'Engineering',
      classification: 'Admin',
    });
  });

  it.each([
    ['a wrong password', { email: 'alice@example.com', password: 'wrong-password' }],
    ['an unknown email', { email: 'nobody@example.com', password: 'correct-horse-battery' }],
  ])('answers 401 to %s', async (_case, body) => {
    expect((await login(apiEvent({ body }))).statusCode).toBe(401);
  });

  it('answers 400 without a password', async () => {
    expect((await login(apiEvent({ body: { email: 'alice@example.com' } }))).statusCode).toBe(400);
  });
});

describe('createfolder', () => {
  it('creates the Folder instance, makes the creator its admin and stores it', async () => {
    const result = await createfolder(apiEvent({ body: { name: 'Specs' }, authorizer: ALICE }));
    expect(result.statusCode).toBe(201);
    const folder = /** @type {{ id: string }} */ (bodyOf(result));
    expect(permit.api.resourceInstances.create).toHaveBeenCalledWith({
      key: folder.id,
      tenant: 'default',
      resource: 'Folder',
    });
    expect(permit.api.roleAssignments.assign).toHaveBeenCalledWith({
      user: ALICE.email,
      role: 'admin',
      resource_instance: `Folder:${folder.id}`,
      tenant: 'default',
    });
    expect(store.items.get(`FOLDER#${folder.id}|FOLDER`)).toMatchObject({ name: 'Specs' });
  });

  it('answers 400 without a name', async () => {
    expect((await createfolder(apiEvent({ body: {}, authorizer: ALICE }))).statusCode).toBe(400);
  });

  it('stores nothing when Permit fails', async () => {
    permit.api.roleAssignments.assign.mockRejectedValueOnce(new Error('Permit is down'));
    const result = await createfolder(apiEvent({ body: { name: 'Specs' }, authorizer: ALICE }));
    expect(result.statusCode).toBe(500);
    expect(store.items.size).toBe(0);
  });
});

describe('createDocument', () => {
  it('asks Permit about a Document with the department, and makes the creator its owner', async () => {
    permit.check.mockResolvedValue(true);
    const result = await createDocument(apiEvent({ body: { name: 'Doc' }, authorizer: ALICE }));
    expect(result.statusCode).toBe(201);
    const document = /** @type {{ id: string }} */ (bodyOf(result));
    expect(permit.check).toHaveBeenCalledWith(ALICE.email, 'create', {
      type: 'Document',
      tenant: 'default',
      attributes: { department: 'Engineering' },
    });
    expect(permit.api.resourceInstances.create).toHaveBeenCalledWith({
      key: document.id,
      tenant: 'default',
      resource: 'Document',
      attributes: { department: 'Engineering' },
    });
    expect(permit.api.roleAssignments.assign).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'owner', resource_instance: `Document:${document.id}` }),
    );
    expect(store.items.get(`DOCUMENT#${document.id}|METADATA`)).toMatchObject({ folderId: null });
  });

  it('answers 403 and writes nothing when the ABAC rules deny', async () => {
    const result = await createDocument(apiEvent({ body: { name: 'Doc' }, authorizer: ALICE }));
    expect(result.statusCode).toBe(403);
    expect(permit.api.resourceInstances.create).not.toHaveBeenCalled();
    expect(store.items.size).toBe(0);
  });

  it('links a document in a folder to it instead of assigning an owner', async () => {
    permit.check.mockResolvedValue(true);
    const folder = bodyOf(
      await createfolder(apiEvent({ body: { name: 'Specs' }, authorizer: ALICE })),
    );
    permit.api.roleAssignments.assign.mockClear();
    const result = await createDocument(
      apiEvent({ body: { name: 'Doc', folderId: folder['id'] }, authorizer: ALICE }),
    );
    expect(result.statusCode).toBe(201);
    const document = /** @type {{ id: string }} */ (bodyOf(result));
    expect(permit.check).toHaveBeenCalledWith(ALICE.email, 'create', `Folder:${folder['id']}`);
    expect(permit.api.relationshipTuples.create).toHaveBeenCalledWith({
      subject: `Folder:${folder['id']}`,
      relation: 'parent',
      object: `Document:${document.id}`,
      tenant: 'default',
    });
    expect(permit.api.roleAssignments.assign).not.toHaveBeenCalled();
    expect(store.items.get(`FOLDER#${folder['id']}|DOCUMENT#${document.id}`)).toBeDefined();
  });

  it('answers 404 for a folder that does not exist', async () => {
    permit.check.mockResolvedValue(true);
    const result = await createDocument(
      apiEvent({ body: { name: 'Doc', folderId: 'missing' }, authorizer: ALICE }),
    );
    expect(result.statusCode).toBe(404);
  });

  it("answers 403 for someone else's folder", async () => {
    permit.check.mockResolvedValue(true);
    const folder = bodyOf(
      await createfolder(apiEvent({ body: { name: 'Specs' }, authorizer: ALICE })),
    );
    permit.check.mockImplementation(
      async (_user, _action, resource) => typeof resource !== 'string',
    );
    const result = await createDocument(
      apiEvent({ body: { name: 'Doc', folderId: folder['id'] }, authorizer: ALICE }),
    );
    expect(result.statusCode).toBe(403);
    expect(permit.api.relationshipTuples.create).not.toHaveBeenCalled();
  });

  it.each([
    ['no name', {}],
    ['a folderId that is not a string', { name: 'Doc', folderId: 42 }],
  ])('answers 400 to %s', async (_case, body) => {
    expect((await createDocument(apiEvent({ body, authorizer: ALICE }))).statusCode).toBe(400);
    expect(permit.check).not.toHaveBeenCalled();
  });
});

describe('getDocument', () => {
  /** @returns {Promise<string>} the new document's ID */
  async function aDocument() {
    permit.check.mockResolvedValueOnce(true);
    const created = await createDocument(apiEvent({ body: { name: 'Doc' }, authorizer: ALICE }));
    return String(bodyOf(created)['id']);
  }

  it('returns the document when Permit allows read on the instance', async () => {
    const id = await aDocument();
    permit.check.mockResolvedValueOnce(true);
    const result = await getDocument(
      apiEvent({ pathParameters: { id }, authorizer: ALICE }),
      context,
    );
    expect(result.statusCode).toBe(200);
    expect(permit.check).toHaveBeenLastCalledWith(ALICE.email, 'read', `Document:${id}`);
    expect(bodyOf(result)).toMatchObject({ message: 'Access Granted!', document: { id } });
  });

  it('answers 403 when Permit denies', async () => {
    const id = await aDocument();
    const result = await getDocument(
      apiEvent({ pathParameters: { id }, authorizer: ALICE }),
      context,
    );
    expect(result.statusCode).toBe(403);
  });

  it('answers 404 for an unknown document, without asking Permit', async () => {
    const result = await getDocument(
      apiEvent({ pathParameters: { id: 'missing' }, authorizer: ALICE }),
      context,
    );
    expect(result.statusCode).toBe(404);
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('answers 500, not 403, when the PDP cannot be reached', async () => {
    const id = await aDocument();
    permit.check.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const result = await getDocument(
      apiEvent({ pathParameters: { id }, authorizer: ALICE }),
      context,
    );
    expect(result.statusCode).toBe(500);
  });
});
