// A stand-in for Permit in the browser test, so CI needs no Permit account: it answers the PDP's
// bulk checks and the API calls the sync and the dashboard make, from e2e/permit-state.ts.
// Anything else gets a 404 and a line on stderr, so a new SDK call fails the test visibly.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PORTS } from '#e2e/fixture';
import { NotFound, PermitState } from '#e2e/permit-state';

const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-project', environment_id: 'e2e-env' };
const FACTS = `/v2/facts/${SCOPE.project_id}/${SCOPE.environment_id}`;
const SCHEMA = `/v2/schema/${SCOPE.project_id}/${SCOPE.environment_id}`;

const state = new PermitState();

type Json = Record<string, unknown>;

async function readBody(req: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text === '' ? {} : JSON.parse(text);
}

async function readJson(req: IncomingMessage): Promise<Json> {
  const value = await readBody(req);
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Expected a JSON object');
  return value as Json;
}

function send(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(payload === undefined ? '' : JSON.stringify(payload));
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');

/** One check from a PDP request: `{ user: { key }, action, resource: { type, tenant } }`. */
function decide(check: unknown): boolean {
  const { user, action, resource } = (check ?? {}) as Json;
  const { key } = (user ?? {}) as Json;
  const { type, tenant } = (resource ?? {}) as Json;
  return state.decide(str(key), str(action), str(type), str(tenant) || 'default');
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://mock');
  const call = `${req.method} ${url.pathname}`;
  const match = (pattern: string) => new RegExp(`^${pattern}$`).exec(call)?.slice(1);
  if (call === 'GET /healthy') return send(res, 200, { status: 'ok' });
  if (!/^Bearer \S+$/.test(req.headers.authorization ?? ''))
    return send(res, 401, { error: 'Send the API key as Authorization: Bearer <key>' });

  if (call === 'POST /allowed/bulk') {
    const checks = await readBody(req);
    if (!Array.isArray(checks)) return send(res, 400, { error: 'Send an array of checks' });
    return send(res, 200, { allow: checks.map((c) => ({ allow: decide(c) })) });
  }
  if (call === 'GET /v2/api-key/scope') return send(res, 200, SCOPE);
  if (call === `GET ${SCHEMA}/roles`)
    return send(
      res,
      200,
      state.roleKeys.map((key) => ({ key, name: key })),
    );

  if (call === `GET ${FACTS}/users`) {
    const data = state.listUsers();
    return send(res, 200, { data, total_count: data.length, page_count: 1 });
  }
  let m = match(`PUT ${FACTS}/users/([^/]+)`);
  if (m) {
    const key = decodeURIComponent(m[0]!);
    const body = await readJson(req);
    const created = state.syncUser({
      key,
      email: str(body['email']),
      first_name: str(body['first_name']),
      last_name: str(body['last_name']),
    });
    return send(res, created ? 201 : 200, { ...body, key, id: key });
  }
  m = match(`DELETE ${FACTS}/users/([^/]+)`);
  if (m) return send(res, 204, state.deleteUser(decodeURIComponent(m[0]!)));
  m = match(`(POST|DELETE) ${FACTS}/role_assignments`);
  if (m) {
    const { user: key, role, tenant } = await readJson(req);
    const user = str(key);
    if (m[0] === 'POST') {
      state.assign(user, str(role), str(tenant));
      return send(res, 201, { user, role, tenant });
    }
    state.unassign(user, str(role), str(tenant));
    return send(res, 204, undefined);
  }
  if (call === `GET ${FACTS}/role_assignments`) {
    const user = url.searchParams.get('user') ?? '';
    const tenant = url.searchParams.get('tenant') ?? 'default';
    return send(
      res,
      200,
      state.rolesOf(user, tenant).map((role) => ({ user, role, tenant })),
    );
  }

  if (call === `GET ${FACTS}/tenants`) return send(res, 200, [...state.tenants.values()]);
  if (call === `POST ${FACTS}/tenants`) {
    const { key, name } = await readJson(req);
    state.tenants.set(str(key), { key: str(key), name: str(name) });
    return send(res, 201, state.tenant(str(key)));
  }
  m = match(`(GET|PATCH|DELETE) ${FACTS}/tenants/([^/]+)`);
  if (m) {
    const key = decodeURIComponent(m[1]!);
    if (m[0] === 'GET') return send(res, 200, state.tenant(key));
    if (m[0] === 'DELETE') return send(res, 204, state.deleteTenant(key));
    const { name } = await readJson(req);
    state.tenants.set(key, { key, name: str(name) || state.tenant(key).name });
    return send(res, 200, state.tenant(key));
  }

  console.error(`mock-permit: no stand-in for ${call}`);
  return send(res, 404, { error: `The mock has no ${call}` });
}

createServer((req, res) => {
  route(req, res).catch((err: unknown) => {
    if (err instanceof NotFound) return send(res, 404, err.response.data);
    console.error('mock-permit:', err);
    return send(res, 400, { error: String(err) });
  });
}).listen(PORTS.permit, '127.0.0.1', () => {
  console.log(`mock-permit listening on port ${PORTS.permit}`);
});
