/**
 * A stand-in for Permit in the browser test, so CI needs no Permit account: an HTTP server over
 * e2e/permit-model.ts that answers the PDP's `/allowed` and `/user-permissions`, and the facts the
 * app writes through the PDP (users, tenants, role assignments). Anything else gets a 404 and a
 * line on stderr, so a new SDK call fails the test visibly.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PORTS } from '#e2e/fixture';
import { ModelError, PermitModel } from '#e2e/permit-model';

const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-project', environment_id: 'e2e-env' };
const FACTS = `/v2/facts/${SCOPE.project_id}/${SCOPE.environment_id}`;

const model = new PermitModel();

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

async function body(req: IncomingMessage): Promise<Json> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  const parsed: unknown = text === '' ? {} : JSON.parse(text);
  if (!isObject(parsed)) throw new ModelError(400, 'Send a JSON object');
  return parsed;
}

function send(res: ServerResponse, status: number, payload?: unknown) {
  if (payload === undefined) {
    res.writeHead(status).end();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const path = new URL(req.url ?? '/', 'http://mock').pathname;
  const call = `${req.method} ${path}`;
  if (call === 'GET /healthy' || call === 'GET /ready') return send(res, 200, { status: 'ok' });
  if (!/^Bearer \S+$/.test(req.headers.authorization ?? ''))
    return send(res, 401, { error: 'Send the API key as Authorization: Bearer <key>' });

  // The PDP.
  if (call === 'POST /allowed') {
    const input = await body(req);
    const user = isObject(input['user']) ? str(input['user']['key']) : undefined;
    const resource = isObject(input['resource']) ? input['resource'] : {};
    const type = str(resource['type']);
    const action = str(input['action']);
    const allow =
      user !== undefined &&
      action !== undefined &&
      type !== undefined &&
      model.check(user, action, { type, tenant: str(resource['tenant']) });
    return send(res, 200, { allow });
  }
  if (call === 'POST /user-permissions') {
    const input = await body(req);
    const user = isObject(input['user']) ? str(input['user']['key']) : undefined;
    if (user === undefined) return send(res, 400, { error: 'Send the user' });
    return send(res, 200, model.userPermissions(user));
  }

  // The API, or the facts the PDP passes on to it.
  if (call === 'GET /v2/api-key/scope') return send(res, 200, SCOPE);
  if (!path.startsWith(`${FACTS}/`)) {
    console.error(`mock-permit: no stand-in for ${call}`);
    return send(res, 404, { error: `The mock has no ${call}` });
  }
  const [collection, key] = path
    .slice(FACTS.length + 1)
    .split('/')
    .map((part) => decodeURIComponent(part));

  if (collection === 'users' && req.method === 'PUT' && key !== undefined) {
    const fields = await body(req);
    const created = model.syncUser({ ...fields, key });
    return send(res, created ? 201 : 200, { ...fields, key, id: key });
  }
  if (collection === 'tenants' && req.method === 'POST' && key === undefined) {
    const tenant = await body(req);
    const [tenantKey, name] = [str(tenant['key']), str(tenant['name'])];
    if (tenantKey === undefined || name === undefined)
      return send(res, 422, { error: 'Send key and name' });
    model.createTenant(tenantKey, name);
    return send(res, 200, { key: tenantKey, name, id: tenantKey });
  }
  if (collection === 'tenants' && req.method === 'PATCH' && key !== undefined) {
    const name = str((await body(req))['name']);
    if (name === undefined) return send(res, 422, { error: 'Send name' });
    model.updateTenant(key, name);
    return send(res, 200, { key, name, id: key });
  }
  if (collection === 'tenants' && req.method === 'DELETE' && key !== undefined) {
    model.deleteTenant(key);
    return send(res, 204);
  }
  if (collection === 'role_assignments' && req.method === 'POST' && key === undefined) {
    const input = await body(req);
    const [user, role, tenant] = [input['user'], input['role'], input['tenant']].map(str);
    if (user === undefined || role === undefined || tenant === undefined)
      return send(res, 422, { error: 'Send user, role and tenant' });
    model.assign({ user, role, tenant });
    return send(res, 200, { user, role, tenant });
  }

  console.error(`mock-permit: no stand-in for ${call}`);
  return send(res, 404, { error: `The mock has no ${call}` });
}

createServer((req, res) => {
  route(req, res).catch((err: unknown) => {
    if (err instanceof ModelError) return send(res, err.status, { detail: err.message });
    console.error('mock-permit:', err);
    return send(res, 400, { error: String(err) });
  });
}).listen(PORTS.permit, '127.0.0.1', () => {
  console.log(`mock-permit listening on port ${PORTS.permit}`);
});
