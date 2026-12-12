// A stand-in for Permit in the visual test, so CI needs no Permit account: an HTTP server over
// e2e/permit-model.ts that answers the PDP's checks (/allowed, /allowed/bulk, /user-permissions)
// and the API calls the app and the demo data setup make. Anything else gets a 404 and a line on
// stderr, so a new SDK call fails the test visibly.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PORTS } from '#e2e/fixture';
import { type Assignment, type CheckResource, ModelError, PermitModel } from '#e2e/permit-model';

const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-project', environment_id: 'e2e-env' };
const FACTS = `/v2/facts/${SCOPE.project_id}/${SCOPE.environment_id}`;

const model = new PermitModel();

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

async function body(req: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text === '' ? undefined : JSON.parse(text);
}

function send(res: ServerResponse, status: number, payload?: unknown) {
  if (payload === undefined) {
    res.writeHead(status).end();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

/** Answers one check the way the PDP running the example's policy does. */
function decide(input: unknown): boolean {
  if (!isObject(input) || !isObject(input['user']) || !isObject(input['resource']))
    throw new ModelError(400, 'A check needs user, action and resource');
  const user = str(input['user']['key']);
  const action = str(input['action']);
  const { type, key, tenant } = input['resource'];
  if (user === undefined || action === undefined || typeof type !== 'string') return false;
  const resource: CheckResource = { type, key: str(key), tenant: str(tenant) };
  return model.check(user, action, resource);
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://mock');
  const path = url.pathname;
  const call = `${req.method} ${path}`;
  const query = (name: string) => url.searchParams.get(name) ?? undefined;
  if (call === 'GET /healthy' || call === 'GET /ready') return send(res, 200, { status: 'ok' });
  if (!/^Bearer \S+$/.test(req.headers.authorization ?? ''))
    return send(res, 401, { error: 'Send the API key as Authorization: Bearer <key>' });

  // The PDP.
  if (call === 'POST /allowed') return send(res, 200, { allow: decide(await body(req)) });
  if (call === 'POST /allowed/bulk') {
    const checks = await body(req);
    if (!Array.isArray(checks)) return send(res, 400, { error: 'Send an array of checks' });
    return send(res, 200, { allow: checks.map((c) => ({ allow: decide(c) })) });
  }
  if (call === 'POST /user-permissions') {
    const input = await body(req);
    if (!isObject(input) || !isObject(input['user']) || typeof input['user']['key'] !== 'string')
      return send(res, 400, { error: 'Send the user' });
    const tenants = Array.isArray(input['tenants']) ? input['tenants'].map(String) : undefined;
    return send(res, 200, model.userPermissions(input['user']['key'], tenants));
  }

  // The API.
  if (call === 'GET /v2/api-key/scope') return send(res, 200, SCOPE);
  const user = new RegExp(`^${FACTS}/users/([^/]+)$`).exec(path)?.[1];
  if (req.method === 'PUT' && user !== undefined) {
    const fields = await body(req);
    const key = decodeURIComponent(user);
    const created = model.syncUser({ ...(isObject(fields) ? fields : {}), key });
    return send(res, created ? 201 : 200, { ...(isObject(fields) ? fields : {}), key, id: key });
  }
  if (call === `GET ${FACTS}/tenants`)
    return send(
      res,
      200,
      [...model.tenants].map(([key, name]) => ({ key, name })),
    );
  if (call === `POST ${FACTS}/tenants`) {
    const tenant = await body(req);
    const key = isObject(tenant) ? str(tenant['key']) : undefined;
    const name = isObject(tenant) ? str(tenant['name']) : undefined;
    if (key === undefined || name === undefined)
      return send(res, 400, { error: 'Send key and name' });
    model.createTenant(key, name);
    return send(res, 200, { key, name });
  }
  if (call === `GET ${FACTS}/resource_instances`) {
    const tenant = query('tenant');
    return send(
      res,
      200,
      [...model.instances]
        .filter(([, t]) => tenant === undefined || t === tenant)
        .map(([key, t]) => ({ key, tenant: t, resource: 'Ticket' })),
    );
  }
  if (call === `POST ${FACTS}/resource_instances`) {
    const instance = await body(req);
    if (!isObject(instance)) return send(res, 400, { error: 'Send key, resource and tenant' });
    const [key, resource, tenant] = [instance['key'], instance['resource'], instance['tenant']].map(
      str,
    );
    if (key === undefined || resource === undefined || tenant === undefined)
      return send(res, 400, { error: 'Send key, resource and tenant' });
    model.createInstance(resource, key, tenant);
    return send(res, 200, { key, resource, tenant });
  }
  const instance = new RegExp(`^${FACTS}/resource_instances/([^/]+)$`).exec(path)?.[1];
  if (req.method === 'DELETE' && instance !== undefined) {
    model.deleteInstance(decodeURIComponent(instance));
    return send(res, 204);
  }
  if (call === `GET ${FACTS}/role_assignments`)
    return send(res, 200, model.assignmentsOf(query('user') ?? '', query('tenant')));
  if (call === `POST ${FACTS}/role_assignments`) {
    const input = await body(req);
    if (!isObject(input)) return send(res, 400, { error: 'Send user, role and tenant' });
    const [u, role, tenant, resourceInstance] = [
      input['user'],
      input['role'],
      input['tenant'],
      input['resource_instance'],
    ].map(str);
    if (u === undefined || role === undefined || tenant === undefined)
      return send(res, 400, { error: 'Send user, role and tenant' });
    const assignment: Assignment = { user: u, role, tenant };
    if (resourceInstance !== undefined) assignment.resource_instance = resourceInstance;
    model.assign(assignment);
    return send(res, 200, assignment);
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
