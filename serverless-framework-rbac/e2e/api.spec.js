// The blog post's walkthrough, end to end through API Gateway (serverless-offline), the TOKEN
// authorizer, the Lambda functions and DynamoDB Local, with e2e/mock-permit.js deciding.
import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import jwt from 'jsonwebtoken';
import { APP_ENV } from '#e2e/fixture';

/** @typedef {import('@playwright/test').APIRequestContext} APIRequestContext */

const RUN = Date.now();
const PASSWORD = 'correct-horse-battery';
const ALICE = {
  email: `alice.${RUN}@example.com`,
  department: 'Engineering',
  classification: 'Admin',
};
const BOB = {
  email: `bob.${RUN}@example.com`,
  department: 'Engineering',
  classification: 'regular',
};
const CAROL = { email: `carol.${RUN}@example.com`, department: 'QA', classification: 'Admin' };

/**
 * Registers the user and returns the Authorization header of their login token.
 *
 * @param {APIRequestContext} request
 * @param {{ email: string; department: string; classification: string }} user
 * @returns {Promise<{ Authorization: string }>}
 */
async function signUp(request, user) {
  const registered = await request.post('auth/register', { data: { ...user, password: PASSWORD } });
  expect(registered.status()).toBe(201);
  const login = await request.post('auth/login', {
    data: { email: user.email, password: PASSWORD },
  });
  expect(login.status()).toBe(200);
  const { token } = await login.json();
  return { Authorization: `Bearer ${token}` };
}

test.describe.configure({ mode: 'serial' });

test('ABAC, ReBAC and the authorizer decide every request', async ({ request }) => {
  const alice = await signUp(request, ALICE);
  const bob = await signUp(request, BOB);
  const carol = await signUp(request, CAROL);

  await test.step('registering an email twice is refused', async () => {
    const again = await request.post('auth/register', { data: { ...ALICE, password: PASSWORD } });
    expect(again.status()).toBe(409);
  });

  await test.step('the authorizer turns away missing and forged tokens', async () => {
    expect((await request.get('documents/any')).status()).toBe(401);
    // The original example signed tokens with the user's email, so anyone could forge one.
    const forged = await request.get('documents/any', {
      headers: { Authorization: `Bearer ${forgeWithEmail(ALICE.email)}` },
    });
    expect(forged.status()).toBe(401);
  });

  const doc =
    await test.step('ABAC: an Engineering admin creates an Engineering document', async () => {
      const created = await request.post('document', {
        headers: alice,
        data: { name: 'Design doc' },
      });
      expect(created.status()).toBe(201);
      const body = await created.json();
      expect(body).toMatchObject({ name: 'Design doc', department: 'Engineering', folderId: null });
      return /** @type {{ id: string }} */ (body);
    });

  await test.step('ABAC: a regular Engineering user may not create documents', async () => {
    const denied = await request.post('document', { headers: bob, data: { name: 'Notes' } });
    expect(denied.status()).toBe(403);
  });

  await test.step('the owner reads the document, a QA admin may not', async () => {
    const read = await request.get(`documents/${doc.id}`, { headers: alice });
    expect(read.status()).toBe(200);
    expect(await read.json()).toMatchObject({
      message: 'Access Granted!',
      document: { id: doc.id },
    });
    expect((await request.get(`documents/${doc.id}`, { headers: carol })).status()).toBe(403);
  });

  const folder = await test.step('any user creates a folder and becomes its admin', async () => {
    const created = await request.post('folders', { headers: alice, data: { name: 'Specs' } });
    expect(created.status()).toBe(201);
    return /** @type {{ id: string }} */ (await created.json());
  });

  const inFolder = await test.step('the folder admin adds a document to it', async () => {
    const created = await request.post('document', {
      headers: alice,
      data: { name: 'API spec', folderId: folder.id },
    });
    expect(created.status()).toBe(201);
    return /** @type {{ id: string }} */ (await created.json());
  });

  await test.step("a QA admin may not add documents to someone else's folder", async () => {
    const denied = await request.post('document', {
      headers: carol,
      data: { name: 'Test plan', folderId: folder.id },
    });
    expect(denied.status()).toBe(403);
    const missing = await request.post('document', {
      headers: carol,
      data: { name: 'Test plan', folderId: 'no-such-folder' },
    });
    expect(missing.status()).toBe(404);
  });

  await test.step('ReBAC: Folder:editor derives Document:editor', async () => {
    expect((await request.get(`documents/${inFolder.id}`, { headers: carol })).status()).toBe(403);
    execFileSync('node', ['scripts/assign-folder-role.js', CAROL.email, folder.id, 'editor'], {
      env: { ...process.env, ...APP_ENV },
    });
    expect((await request.get(`documents/${inFolder.id}`, { headers: carol })).status()).toBe(200);
    // The role is on the folder only: the document outside it stays closed.
    expect((await request.get(`documents/${doc.id}`, { headers: carol })).status()).toBe(403);
  });

  await test.step('an unknown document is a 404', async () => {
    expect((await request.get('documents/no-such-document', { headers: alice })).status()).toBe(
      404,
    );
  });
});

/**
 * A token made the way the original example made them: HS256 with the user's email as the key.
 *
 * @param {string} email
 * @returns {string}
 */
function forgeWithEmail(email) {
  const claims = { department: 'Engineering', classification: 'Admin' };
  return jwt.sign(claims, email, { subject: email });
}
