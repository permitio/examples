/**
 * A stand-in for Permit in the browser test, so CI needs no Permit account. The Edge Functions,
 * which run in the Supabase CLI's containers, reach it at host.docker.internal: it answers the API
 * calls they make (the API key's scope, reading and syncing a user, role assignments) and the PDP's
 * `POST /allowed`, deciding from the roles in scripts/policy.ts.
 *
 * `POST /e2e/promote` with `{ "email": … }` makes that user an Admin and nothing else: the step the
 * blog post does in the Permit console. Any other call answers 404 and is logged, so a new call the
 * functions make shows up in the test's log.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PERMIT_PORT } from '#e2e/env';
import { ADMIN_ROLE, TENANT } from '#functions/handlers';
import { ADMIN, EMPLOYEE } from '#scripts/policy';

const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-proj', environment_id: 'e2e-env' };
const FACTS = '/v2/facts/[^/]+/[^/]+';
const USER_PATH = new RegExp(`^${FACTS}/users/([^/]+)$`);
const ROLE_ASSIGNMENTS_PATH = new RegExp(`^${FACTS}/role_assignments$`);
const PERMISSIONS: Record<string, readonly string[]> = {
  [ADMIN.key]: ADMIN.permissions ?? [],
  [EMPLOYEE.key]: EMPLOYEE.permissions ?? [],
};

/** Users by key, with their email and their roles in todo-tenant. */
const users = new Map<string, { email: string; roles: Set<string> }>();

interface CheckInput {
  user?: { key?: unknown };
  action?: unknown;
  resource?: { type?: unknown; tenant?: unknown };
}

function decide(input: CheckInput): boolean {
  const user = users.get(String(input.user?.key));
  if (user === undefined || input.resource?.tenant !== TENANT) return false;
  const permission = `${String(input.resource.type)}:${String(input.action)}`;
  return [...user.roles].some((role) => PERMISSIONS[role]?.includes(permission) === true);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return body === '' ? {} : (JSON.parse(body) as Record<string, unknown>);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://mock').pathname;
  const route = `${req.method} ${path}`;

  if (route === 'GET /healthy') return send(res, 200, { status: 'ok' });
  if (route === 'GET /v2/api-key/scope') return send(res, 200, SCOPE);

  const userPath = USER_PATH.exec(path);
  if (userPath !== null) {
    const key = decodeURIComponent(userPath[1] ?? '');
    const user = users.get(key);
    if (req.method === 'GET') {
      if (user === undefined) return send(res, 404, { message: `No user ${key}.` });
      return send(res, 200, { key, email: user.email });
    }
    if (req.method === 'PUT') {
      const body = await readJson(req);
      const email = String(body['email'] ?? '');
      users.set(key, { email, roles: user?.roles ?? new Set() });
      console.info(`synced user ${key} (${email})`);
      return send(res, 200, { ...body, key });
    }
  }
  if (req.method === 'POST' && ROLE_ASSIGNMENTS_PATH.test(path)) {
    const body = await readJson(req);
    const user = users.get(String(body['user']));
    if (user === undefined || body['tenant'] !== TENANT) {
      return send(res, 404, { message: 'No such user or tenant.' });
    }
    const role = String(body['role']);
    if (user.roles.has(role)) return send(res, 409, { message: 'already assigned' });
    user.roles.add(role);
    console.info(`assigned ${role} to ${user.email}`);
    return send(res, 200, body);
  }
  if (route === 'POST /allowed') {
    const input = (await readJson(req)) as CheckInput;
    const allow = decide(input);
    console.info(`allowed ${String(input.user?.key)} ${String(input.action)} = ${allow}`);
    return send(res, 200, { allow });
  }
  if (route === 'POST /e2e/promote') {
    const email = (await readJson(req))['email'];
    const user = [...users.values()].find((candidate) => candidate.email === email);
    if (user === undefined)
      return send(res, 404, { message: `No user with email ${String(email)}.` });
    user.roles = new Set([ADMIN_ROLE]);
    console.info(`promoted ${String(email)} to ${ADMIN_ROLE}`);
    return send(res, 200, { email, roles: [ADMIN_ROLE] });
  }

  console.warn(`unhandled ${route}`);
  return send(res, 404, { message: `The Permit stand-in does not answer ${route}.` });
}

// All interfaces: the Edge Functions call in from Docker, through host.docker.internal.
createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    console.error(`${req.method} ${req.url} failed: ${String(error)}`);
    send(res, 500, { message: String(error) });
  });
}).listen(PERMIT_PORT, '0.0.0.0', () => {
  console.info(`Permit stand-in listening on :${PERMIT_PORT}`);
});
