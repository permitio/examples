// A test-only stand-in for Permit, for the browser tests, which run without a Permit account. One
// HTTP server answers both parts the backend talks to:
// - the PDP's `POST /allowed`, decided by e2e/permit-model.ts from this example's policy;
// - the Permit API writes the backend makes (order instances and `Order#Vendor`), which it keeps in
//   memory, so the instance roles the backend assigns decide later checks (ReBAC).
// It starts as Permit is right after the setup script has run. Never point a real deployment at it:
// it answers every caller and checks no API key.
// Run: node e2e/fake-permit.ts (PORT, default 7766). playwright.config.ts starts it.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { PermitModel, type CheckInput, type RoleAssignment } from '#e2e/permit-model';

const FACTS = /^\/v2\/facts\/[^/]+\/[^/]+\/(?<collection>[a-z_]+)(?:\/(?<id>[^/]+))?$/;

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
}

function reply(res: ServerResponse, status: number, body: unknown = {}): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

/** One API write, by `METHOD collection[/:id]`; `undefined` for a call this fake does not know. */
function write(
  model: PermitModel,
  route: string,
  id: string | undefined,
  body: Record<string, unknown>,
): number | undefined {
  switch (route) {
    case 'POST resource_instances':
      return model.createInstance(String(body['resource']), String(body['key']));
    case 'DELETE resource_instances/:id':
      return model.deleteInstance(id ?? '');
    case 'POST role_assignments':
      return model.assign(body as unknown as RoleAssignment);
    default:
      return undefined;
  }
}

async function handle(model: PermitModel, req: IncomingMessage, res: ServerResponse) {
  const method = req.method ?? 'GET';
  const path = new URL(req.url ?? '/', 'http://fake-permit').pathname;
  const body = await readJson(req);

  if (method === 'GET' && path === '/healthy') return reply(res, 200, { status: 'ok' });
  if (method === 'POST' && path === '/allowed') {
    return reply(res, 200, { allow: model.allowed(body as unknown as CheckInput) });
  }
  if (method === 'GET' && path === '/v2/api-key/scope') {
    return reply(res, 200, {
      organization_id: 'fake-org',
      project_id: 'fake-project',
      environment_id: 'fake-env',
    });
  }
  const facts = FACTS.exec(path)?.groups;
  if (facts?.['collection'] !== undefined) {
    const id = facts['id'] === undefined ? undefined : decodeURIComponent(facts['id']);
    const route = `${method} ${facts['collection']}${id === undefined ? '' : '/:id'}`;
    const status = write(model, route, id, body);
    if (status !== undefined) return reply(res, status, status >= 400 ? { error: 'fake' } : body);
  }
  // A call the backend makes that this stand-in does not know: fail it, and say so in the log.
  console.error(`fake-permit: no answer for ${method} ${path}`);
  return reply(res, 501, { error: `fake-permit does not implement ${method} ${path}` });
}

export function createFakePermit(model = new PermitModel()): Server {
  return createServer((req, res) => {
    handle(model, req, res).catch((error: unknown) => {
      console.error('fake-permit:', error);
      reply(res, 500, { error: String(error) });
    });
  });
}

if (import.meta.main) {
  const port = Number(process.env['PORT'] || 7766);
  const server = createFakePermit().listen(port, '127.0.0.1', () => {
    console.log(`Fake Permit on http://127.0.0.1:${port}`);
  });
  process.on('SIGTERM', () => server.close());
}
