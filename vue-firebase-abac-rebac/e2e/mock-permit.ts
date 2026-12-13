// A stand-in for Permit, for the browser tests only: it answers the PDP checks and the few API
// calls the backend's permitio client makes, from the policy in setup/policy.ts
// (e2e/policy-engine.ts), so the tests need neither a Permit account nor the PDP container.
// playwright.config.ts starts it; the app never does. It serves the PDP and the API on one port.
// Run: node e2e/mock-permit.ts (PORT, default 7766).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { assignRole, type CheckQuery, demoState, isAllowed } from '#e2e/policy-engine';

const PROJECT = 'mock-project';
const ENVIRONMENT = 'mock-env';
const FACTS = `/v2/facts/${PROJECT}/${ENVIRONMENT}`;

const isCheckQuery = (value: unknown): value is CheckQuery => {
  const query = value as Partial<CheckQuery> | null;
  return (
    typeof query?.user?.key === 'string' &&
    typeof query.action === 'string' &&
    typeof query.resource?.type === 'string'
  );
};

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return JSON.parse(body) as Record<string, unknown>;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function createMockPermit(): Server {
  const state = demoState();

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://mock');
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /healthy' || route === 'GET /ready') {
      send(res, 200, { status: 'ok' });
      return;
    }
    if (!req.headers.authorization?.startsWith('Bearer ')) {
      send(res, 401, { detail: 'Missing the Bearer token the SDK sends.' });
      return;
    }

    if (route === 'POST /allowed') {
      const query = await readJson(req);
      if (!isCheckQuery(query)) {
        send(res, 422, { detail: 'Not a check request.' });
        return;
      }
      send(res, 200, { allow: isAllowed(state, query) });
      return;
    }
    if (route === 'GET /v2/api-key/scope') {
      send(res, 200, {
        organization_id: 'mock-org',
        project_id: PROJECT,
        environment_id: ENVIRONMENT,
      });
      return;
    }
    const userSync = new RegExp(`^PUT ${FACTS}/users/([^/]+)$`).exec(route);
    if (userSync) {
      send(res, 200, { ...(await readJson(req)), key: decodeURIComponent(userSync[1] ?? '') });
      return;
    }
    if (route === `GET ${FACTS}/role_assignments`) {
      const user = url.searchParams.get('user') ?? '';
      const tenant = url.searchParams.get('tenant');
      // The API pages its answer; everything fits on the first page.
      const roles =
        url.searchParams.get('page') === '1' || !url.searchParams.has('page')
          ? [...(state.roles.get(user) ?? [])].map((role) => ({ user, role, tenant }))
          : [];
      send(res, 200, roles);
      return;
    }
    if (route === `POST ${FACTS}/role_assignments`) {
      const body = await readJson(req);
      const { user, role, resource_instance: instance } = body;
      if (typeof user !== 'string' || typeof role !== 'string') {
        send(res, 422, { detail: 'A role assignment needs a user and a role.' });
        return;
      }
      assignRole(state, user, role, typeof instance === 'string' ? instance : undefined);
      send(res, 200, body);
      return;
    }
    if (route === `POST ${FACTS}/resource_instances`) {
      send(res, 200, await readJson(req));
      return;
    }
    // Fail loudly, so a new kind of call in the app shows up as a test failure, not a deny.
    console.error(`mock Permit: no route ${route}`);
    send(res, 404, { detail: `The mock Permit does not answer ${route}.` });
  }

  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error('mock Permit: %s %s failed:', req.method, req.url, error);
      send(res, 400, { detail: 'The request body is not valid JSON.' });
    });
  });
}

if (import.meta.main) {
  const port = Number(process.env['PORT'] || 7766);
  const server = createMockPermit().listen(port, '127.0.0.1', () => {
    console.log(`Mock Permit on http://127.0.0.1:${port}`);
  });
  process.on('SIGTERM', () => server.close());
}
