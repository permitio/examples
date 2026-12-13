import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TENANT } from '#app/permissions';
import { createService, MAX_BULK_CHECKS, type PermitClient } from '#server/app';

const APP_ORIGIN = 'http://localhost:3000';

/** A Permit client that allows only `read`, unless a test says otherwise. */
const permit = {
  check: vi.fn<PermitClient['check']>(),
  bulkCheck: vi.fn<PermitClient['bulkCheck']>(),
};

let server: Server;
let url: string;

beforeAll(async () => {
  server = createService({ permit, appOrigin: APP_ORIGIN }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  permit.check.mockReset().mockImplementation(async (_user, action) => action === 'read');
  permit.bulkCheck
    .mockReset()
    .mockImplementation(async (checks) => checks.map(({ action }) => action === 'read'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

const bulk = (body: unknown) =>
  fetch(`${url}/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('GET /', () => {
  it('answers { permitted } from permit.check in the default tenant', async () => {
    const response = await fetch(`${url}/?user=jane.doe@taskflow.com&action=read&resource=tasks`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ permitted: true });
    expect(permit.check).toHaveBeenCalledWith('jane.doe@taskflow.com', 'read', {
      type: 'tasks',
      tenant: TENANT,
    });
  });

  it('answers permitted: false on a deny', async () => {
    const response = await fetch(`${url}/?user=u&action=delete&resource=tasks`);
    expect(await response.json()).toEqual({ permitted: false });
  });

  it.each([
    ['without a user', 'action=read&resource=tasks', 'user'],
    ['with an empty action', 'user=u&action=&resource=tasks', 'action'],
    ['with a repeated resource', 'user=u&action=read&resource=a&resource=b', 'resource'],
    ['with a key too long', `user=${'u'.repeat(257)}&action=read&resource=tasks`, 'user'],
  ])('answers 400 %s, without asking Permit', async (_case, query, field) => {
    const response = await fetch(`${url}/?${query}`);

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(field);
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('answers 502 when Permit fails, saying what it asked', async () => {
    permit.check.mockRejectedValue(new Error('connect ECONNREFUSED'));

    const response = await fetch(`${url}/?user=u&action=read&resource=tasks`);

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'Permit could not check read on tasks for u.' });
  });
});

describe('POST /bulk', () => {
  it('answers one boolean per check, in the order asked, from one bulkCheck', async () => {
    const response = await bulk({
      user: 'jamie.chen@taskflow.com',
      resourcesAndActions: [
        { action: 'create', resource: 'tasks' },
        { action: 'read', resource: 'projects', resourceAttributes: { owner: 'jamie' } },
        { action: 'delete', resource: 'projects' },
      ],
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([false, true, false]);
    expect(permit.bulkCheck).toHaveBeenCalledOnce();
    expect(permit.bulkCheck).toHaveBeenCalledWith([
      {
        user: 'jamie.chen@taskflow.com',
        action: 'create',
        resource: { type: 'tasks', tenant: TENANT, attributes: {} },
      },
      {
        user: 'jamie.chen@taskflow.com',
        action: 'read',
        resource: { type: 'projects', tenant: TENANT, attributes: { owner: 'jamie' } },
      },
      {
        user: 'jamie.chen@taskflow.com',
        action: 'delete',
        resource: { type: 'projects', tenant: TENANT, attributes: {} },
      },
    ]);
  });

  it.each([
    ['without a user', { resourcesAndActions: [{ action: 'read', resource: 'tasks' }] }, 'user'],
    ['without checks', { user: 'u', resourcesAndActions: [] }, 'resourcesAndActions'],
    [
      'with checks that are not a list',
      { user: 'u', resourcesAndActions: {} },
      'resourcesAndActions',
    ],
    [
      'with too many checks',
      {
        user: 'u',
        resourcesAndActions: Array.from({ length: MAX_BULK_CHECKS + 1 }, () => ({
          action: 'read',
          resource: 'tasks',
        })),
      },
      'resourcesAndActions',
    ],
    [
      'with a check without an action',
      { user: 'u', resourcesAndActions: [{ resource: 'tasks' }] },
      'resourcesAndActions[0].action',
    ],
    [
      'with a check that is not an object',
      { user: 'u', resourcesAndActions: ['read:tasks'] },
      'resourcesAndActions[0].action',
    ],
    [
      'with attributes that are not an object',
      {
        user: 'u',
        resourcesAndActions: [{ action: 'read', resource: 't', resourceAttributes: [] }],
      },
      'resourceAttributes',
    ],
  ])('answers 400 %s, without asking Permit', async (_case, body, field) => {
    const response = await bulk(body);

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(field);
    expect(permit.bulkCheck).not.toHaveBeenCalled();
  });

  it('answers 400 to a body that is not JSON', async () => {
    const response = await bulk('{');

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'The request body is not valid JSON.' });
  });

  it('answers 502 when Permit fails', async () => {
    permit.bulkCheck.mockRejectedValue(new Error('timeout'));

    const response = await bulk({
      user: 'u',
      resourcesAndActions: [{ action: 'read', resource: 'tasks' }],
    });

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'Permit could not check 1 checks for u.' });
  });
});

describe('CORS', () => {
  it("lets only the app's origin read the answers", async () => {
    const response = await fetch(`${url}/?user=u&action=read&resource=tasks`);
    expect(response.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN);
  });

  it('answers the preflight of a JSON POST with 204', async () => {
    const response = await fetch(`${url}/bulk`, {
      method: 'OPTIONS',
      headers: { Origin: APP_ORIGIN, 'Access-Control-Request-Method': 'POST' },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-methods')).toBe('GET, POST');
    expect(response.headers.get('access-control-allow-headers')).toBe('Content-Type');
    expect(permit.bulkCheck).not.toHaveBeenCalled();
  });
});

describe('the other routes', () => {
  it('answers GET /health', async () => {
    const response = await fetch(`${url}/health`);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('answers 404 to a route it does not have', async () => {
    const response = await fetch(`${url}/allowed`);
    expect(response.status).toBe(404);
  });
});
