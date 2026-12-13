/**
 * A stand-in for Permit in the Playwright run, so CI needs no Permit account. One server plays both
 * parts the app talks to:
 *
 * - the PDP: `POST /allowed` (`permit.check()`), answered from the demo users' roles and the role
 *   permissions that setup writes (`DEMO_USERS` and `ROLES` in scripts/policy.ts), and from the
 *   ABAC rule: a paid user may take the `OWNER_ACTIONS` on a task whose `owner` is that user;
 * - the API: `GET /v2/api-key/scope` and `GET /v2/facts/{project}/{env}/users`, the calls behind
 *   `permit.api.users.list()`, answered with the demo users.
 *
 * Any other request answers 404 and is logged, so a new kind of call fails the run loudly.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PERMIT_PORT } from '#e2e/env';
import { DEMO_USERS, OWNER_ACTIONS, RESOURCE_KEY, ROLES } from '#scripts/policy';
import { TENANT } from '@/lib/config';

interface CheckInput {
  user?: { key?: unknown };
  action?: unknown;
  resource?: { type?: unknown; tenant?: unknown; attributes?: { owner?: unknown } };
}

function isOwnerAction(action: unknown): boolean {
  return OWNER_ACTIONS.some((ownerAction) => ownerAction === action);
}

/**
 * What Permit decides for this input: the user's role in the default tenant, or the ABAC rule for a
 * paid user's own task.
 */
export function decide(input: CheckInput): boolean {
  const user = DEMO_USERS.find((candidate) => candidate.key === input.user?.key);
  if (user === undefined) return false;
  if ((input.resource?.tenant ?? TENANT) !== TENANT) return false;
  const role = ROLES.find((candidate) => candidate.key === user.role);
  const permission = `${String(input.resource?.type)}:${String(input.action)}`;
  if (role?.permissions?.includes(permission) ?? false) return true;
  return (
    user.paid &&
    input.resource?.type === RESOURCE_KEY &&
    isOwnerAction(input.action) &&
    input.resource.attributes?.owner === user.key
  );
}

const SCOPE = { organization_id: 'org', project_id: 'proj', environment_id: 'env' };

function usersPage() {
  const data = DEMO_USERS.map(({ key, first_name, last_name, paid }) => ({
    id: key,
    key,
    email: key,
    first_name,
    last_name,
    organization_id: SCOPE.organization_id,
    project_id: SCOPE.project_id,
    environment_id: SCOPE.environment_id,
    associated_tenants: [],
    roles: [],
    attributes: { paid },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }));
  return { data, total_count: data.length, page_count: 1 };
}

async function readJson(req: IncomingMessage): Promise<CheckInput> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as CheckInput;
}

function send(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://mock').pathname;
  if (req.method === 'GET' && path === '/healthy') {
    send(res, 200, { status: 'ok' });
    return;
  }
  if (req.method === 'POST' && path === '/allowed') {
    const input = await readJson(req);
    const allow = decide(input);
    console.log(
      `allowed ${String(input.user?.key)} ${String(input.action)} ${String(input.resource?.type)}` +
        ` = ${allow}`,
    );
    send(res, 200, { allow });
    return;
  }
  if (req.method === 'GET' && path === '/v2/api-key/scope') {
    send(res, 200, SCOPE);
    return;
  }
  if (
    req.method === 'GET' &&
    path === `/v2/facts/${SCOPE.project_id}/${SCOPE.environment_id}/users`
  ) {
    send(res, 200, usersPage());
    return;
  }
  console.error(`mock Permit has no answer for ${req.method} ${req.url}`);
  send(res, 404, { detail: 'not implemented by the mock Permit server' });
}

/** Starts the mock on 127.0.0.1:E2E_PERMIT_PORT. */
export function startMockPermit() {
  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error(`mock Permit failed on ${req.method} ${req.url}: ${String(error)}`);
      send(res, 500, { detail: 'mock Permit error' });
    });
  });
  return new Promise<typeof server>((resolve) => {
    server.listen(PERMIT_PORT, '127.0.0.1', () => {
      console.log(`mock Permit listening on 127.0.0.1:${PERMIT_PORT}`);
      resolve(server);
    });
  });
}
