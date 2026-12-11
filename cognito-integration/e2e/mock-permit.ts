// A stand-in for Permit in the visual test, so CI needs no Permit account: it answers the PDP's
// checks (/allowed, /allowed/bulk) and the API calls the app's sync makes, from e2e/fixture.ts.
// Anything else gets a 404 and a line on stderr, so a new SDK call fails the test visibly.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PERSONAS, PORTS, ROLE_PERMISSIONS } from '#e2e/fixture';

const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-project', environment_id: 'e2e-env' };
const FACTS = `/v2/facts/${SCOPE.project_id}/${SCOPE.environment_id}`;

/** Each user's roles in the default tenant, starting from the personas'. */
const roles = new Map<string, string[]>(Object.values(PERSONAS).map((p) => [p.sub, [...p.roles]]));
const users = new Set<string>();

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Answers one check the way a PDP running the example's policy would. */
function decide(input: unknown): boolean {
  if (!isObject(input) || !isObject(input['user']) || !isObject(input['resource']))
    throw new Error('A check needs user, action and resource');
  const { key } = input['user'];
  const { type } = input['resource'];
  const action = input['action'];
  if (typeof key !== 'string' || typeof action !== 'string' || type !== 'hello') return false;
  return (roles.get(key) ?? []).some((role) => ROLE_PERMISSIONS[role]?.includes(action) === true);
}

async function body(req: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text === '' ? undefined : JSON.parse(text);
}

function send(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://mock');
  const path = url.pathname;
  const call = `${req.method} ${path}`;
  if (call === 'GET /healthy' || call === 'GET /ready') return send(res, 200, { status: 'ok' });
  if (!/^Bearer \S+$/.test(req.headers.authorization ?? ''))
    return send(res, 401, { error: 'Send the API key as Authorization: Bearer <key>' });

  if (call === 'POST /allowed') return send(res, 200, { allow: decide(await body(req)) });
  if (call === 'POST /allowed/bulk') {
    const checks = await body(req);
    if (!Array.isArray(checks)) return send(res, 400, { error: 'Send an array of checks' });
    return send(res, 200, { allow: checks.map((c) => ({ allow: decide(c) })) });
  }
  if (call === 'GET /v2/api-key/scope') return send(res, 200, SCOPE);

  const user = new RegExp(`^${FACTS}/users/([^/]+)$`).exec(path)?.[1];
  if (req.method === 'PUT' && user !== undefined) {
    const key = decodeURIComponent(user);
    const created = !users.has(key);
    users.add(key);
    const fields = await body(req);
    return send(res, created ? 201 : 200, { ...(isObject(fields) ? fields : {}), key, id: key });
  }
  if (call === `GET ${FACTS}/role_assignments`) {
    const key = url.searchParams.get('user') ?? '';
    const tenant = url.searchParams.get('tenant') ?? 'default';
    return send(
      res,
      200,
      (roles.get(key) ?? []).map((role) => ({ user: key, role, tenant })),
    );
  }
  if (call === `POST ${FACTS}/role_assignments`) {
    const assignment = await body(req);
    if (!isObject(assignment) || typeof assignment['user'] !== 'string')
      return send(res, 400, { error: 'Send user, role and tenant' });
    const { user: key, role } = assignment;
    if (typeof role !== 'string' || ROLE_PERMISSIONS[role] === undefined)
      return send(res, 400, { error: `Unknown role ${String(role)}` });
    roles.set(key, [...(roles.get(key) ?? []), role]);
    return send(res, 201, { user: key, role, tenant: assignment['tenant'] ?? 'default' });
  }

  console.error(`mock-permit: no stand-in for ${call}`);
  return send(res, 404, { error: `The mock has no ${call}` });
}

createServer((req, res) => {
  route(req, res).catch((err: unknown) => {
    console.error('mock-permit:', err);
    send(res, 400, { error: String(err) });
  });
}).listen(PORTS.permit, '127.0.0.1', () => {
  console.log(`mock-permit listening on port ${PORTS.permit}`);
});
