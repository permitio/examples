import type { AddressInfo } from 'node:net';
import { Permit } from 'permitio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMockPermit } from '#e2e/mock-permit';

const server = createMockPermit();
let baseUrl: string;
let permit: Permit;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  permit = new Permit({ token: 'test', pdp: baseUrl, apiUrl: baseUrl, log: { level: 'silent' } });
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('the mock Permit, through the SDK the backend uses', () => {
  it('answers checks from the policy', async () => {
    expect(await permit.check('customer1', 'read', { type: 'Meal', tenant: 'default' })).toBe(true);
    expect(await permit.check('rider1', 'read', { type: 'Meal', tenant: 'default' })).toBe(false);
  });

  it('keeps the instance roles the backend assigns, for ReBAC checks', async () => {
    const resource = { type: 'Order', key: 'abcd1234', tenant: 'default' };
    expect(await permit.check('vendor2', 'fulfill', resource)).toBe(false);
    await permit.api.resourceInstances.create({
      key: 'abcd1234',
      resource: 'Order',
      tenant: 'default',
    });
    await permit.api.roleAssignments.assign({
      user: 'vendor2',
      role: 'vendor',
      resource_instance: 'Order:abcd1234',
      tenant: 'default',
    });
    expect(await permit.check('vendor2', 'fulfill', resource)).toBe(true);
  });

  it('syncs users and lists their roles', async () => {
    await permit.api.users.sync({ key: 'someone', email: 'someone@example.com' });
    expect(await permit.api.users.getAssignedRoles({ user: 'someone', tenant: 'default' })).toEqual(
      [],
    );
    const roles = await permit.api.users.getAssignedRoles({ user: 'admin1', tenant: 'default' });
    expect(roles.map(({ role }) => role)).toEqual(['admin']);
  });
});

describe('the mock Permit over HTTP', () => {
  it('fails loudly on a route it does not know, and without a token', async () => {
    const auth = { authorization: 'Bearer test' };
    const unknown = await fetch(`${baseUrl}/v2/schema/x/y/roles`, { headers: auth });
    expect(unknown.status).toBe(404);
    const anonymous = await fetch(`${baseUrl}/allowed`, { method: 'POST', body: '{}' });
    expect(anonymous.status).toBe(401);
  });

  it('answers 422 for a malformed check and 400 for a body that is not JSON', async () => {
    const headers = { authorization: 'Bearer test' };
    const malformed = await fetch(`${baseUrl}/allowed`, { method: 'POST', headers, body: '{}' });
    expect(malformed.status).toBe(422);
    const garbage = await fetch(`${baseUrl}/allowed`, { method: 'POST', headers, body: '{' });
    expect(garbage.status).toBe(400);
  });
});
