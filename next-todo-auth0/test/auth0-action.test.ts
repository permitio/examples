/**
 * The Auth0 post-login Action in auth0/post-login-action.cjs. Auth0 loads it with require(), which
 * test/setup.ts's module mock doesn't reach, so it runs the real Permit SDK against a local HTTP
 * server that stands in for Permit's API and records each request.
 */
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

interface Recorded {
  method: string;
  path: string;
  body: unknown;
}

interface PostLoginEvent {
  user: { user_id: string; email?: string; given_name?: string; family_name?: string };
  authorization?: { roles: string[] };
  secrets: { PERMIT_API_KEY: string; PERMIT_API_URL?: string };
}

const actionFile = join(import.meta.dirname, '..', 'auth0', 'post-login-action.cjs');
const action = createRequire(import.meta.url)(actionFile) as {
  onExecutePostLogin: (event: PostLoginEvent) => Promise<void>;
};

const requests: Recorded[] = [];
let missingRole = '';
let server: Server;
let apiUrl = '';

/** Answers like Permit's API: the key's scope, then 200 for writes, 404 for an unknown role. */
function permitApi(): Server {
  return createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    req.on('end', () => {
      const path = req.url ?? '';
      const body: unknown = raw === '' ? undefined : JSON.parse(raw);
      res.setHeader('Content-Type', 'application/json');
      if (path === '/v2/api-key/scope') {
        res.end(JSON.stringify({ organization_id: 'o', project_id: 'p', environment_id: 'e' }));
        return;
      }
      requests.push({ method: req.method ?? '', path, body });
      const role = (body as { role?: string } | undefined)?.role;
      if (role !== undefined && role === missingRole) {
        res.statusCode = 404;
        res.end(JSON.stringify({ message: `no role ${role}` }));
        return;
      }
      res.end(JSON.stringify({ key: 'ok' }));
    });
  });
}

beforeAll(async () => {
  server = permitApi().listen(0, '127.0.0.1');
  await once(server, 'listening');
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  requests.length = 0;
  missingRole = '';
});

const ada = {
  user_id: 'auth0|ada',
  email: 'ada@example.com',
  given_name: 'Ada',
  family_name: 'Lovelace',
};

describe('the Auth0 post-login Action', () => {
  it('syncs the user with the Auth0 user ID as key, then assigns each role', async () => {
    await action.onExecutePostLogin({
      user: ada,
      authorization: { roles: ['manager', 'viewer'] },
      secrets: { PERMIT_API_KEY: 'test-key', PERMIT_API_URL: apiUrl },
    });

    expect(requests).toEqual([
      {
        method: 'PUT',
        path: '/v2/facts/p/e/users/auth0%7Cada',
        body: {
          key: 'auth0|ada',
          email: 'ada@example.com',
          first_name: 'Ada',
          last_name: 'Lovelace',
        },
      },
      {
        method: 'POST',
        path: '/v2/facts/p/e/role_assignments',
        body: { user: 'auth0|ada', role: 'manager', tenant: 'default' },
      },
      {
        method: 'POST',
        path: '/v2/facts/p/e/role_assignments',
        body: { user: 'auth0|ada', role: 'viewer', tenant: 'default' },
      },
    ]);
  });

  it('syncs a user without roles when Auth0 sends no authorization', async () => {
    await action.onExecutePostLogin({
      user: { user_id: 'auth0|bob' },
      secrets: { PERMIT_API_KEY: 'test-key', PERMIT_API_URL: apiUrl },
    });

    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'PUT /v2/facts/p/e/users/auth0%7Cbob',
    ]);
  });

  it('fails when a role does not exist in Permit, and assigns no role after it', async () => {
    missingRole = 'Manager';
    await expect(
      action.onExecutePostLogin({
        user: ada,
        authorization: { roles: ['Manager', 'viewer'] },
        secrets: { PERMIT_API_KEY: 'test-key', PERMIT_API_URL: apiUrl },
      }),
    ).rejects.toMatchObject({ response: { status: 404 } });
    expect(requests.filter(({ path }) => path.endsWith('/role_assignments'))).toHaveLength(1);
  });
});
