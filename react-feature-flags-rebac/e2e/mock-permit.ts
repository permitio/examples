// A stand-in for Permit, for the browser tests only: one server that answers the PDP endpoints the
// server's permitio client checks with (/allowed, /allowed/bulk) and the API endpoints it writes
// facts to (resource instances, relationship tuples, role assignments). Decisions come from
// e2e/rebac.ts over the setup script's data plus every fact written since the start, so a new
// document or member counts at once. playwright.config.ts starts it; the app never does.
// Run: node e2e/mock-permit.ts (PORT, default 7766).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isAllowed, seedFacts } from '#e2e/rebac';

/** The part of a permitio check request (`buildCheckInput`) that the decision depends on. */
interface CheckInput {
  user: { key: string };
  action: string;
  resource: { type: string; key?: string; tenant?: string };
}

const isCheckInput = (value: unknown): value is CheckInput => {
  const input = value as Partial<CheckInput> | null;
  return (
    typeof input?.user?.key === 'string' &&
    typeof input.action === 'string' &&
    typeof input.resource?.type === 'string'
  );
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const FACTS =
  /^\/v2\/facts\/[^/]+\/[^/]+\/(resource_instances|relationship_tuples|role_assignments)$/;

async function readJson(req: IncomingMessage): Promise<unknown> {
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return JSON.parse(body);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function createMockPermit(): Server {
  const facts = seedFacts();

  const decide = ({ user, action, resource }: CheckInput) =>
    resource.key !== undefined &&
    isAllowed(facts, user.key, action, `${resource.type}:${resource.key}`, resource.tenant);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = req.url ?? '';
    const route = `${req.method} ${path}`;
    if (route === 'GET /healthy' || route === 'GET /ready') {
      send(res, 200, { status: 'ok' });
      return;
    }
    if (!req.headers.authorization?.startsWith('Bearer ')) {
      send(res, 401, { detail: 'Missing the Bearer token the SDK sends.' });
      return;
    }
    if (route === 'GET /v2/api-key/scope') {
      send(res, 200, { organization_id: 'org', project_id: 'proj', environment_id: 'env' });
      return;
    }
    const factsWrite = req.method === 'POST' ? FACTS.exec(path) : null;
    if (route !== 'POST /allowed' && route !== 'POST /allowed/bulk' && factsWrite === null) {
      // Fail loudly, so a new kind of call in the app shows up as a test failure, not a deny.
      console.error(`mock Permit: no route ${route}`);
      send(res, 404, { detail: `The mock Permit does not answer ${route}.` });
      return;
    }
    const body = await readJson(req);
    if (factsWrite !== null) {
      if (!isRecord(body)) {
        send(res, 422, { detail: 'Not a JSON object.' });
        return;
      }
      const [, kind] = factsWrite;
      if (kind === 'relationship_tuples') {
        facts.tuples.push({
          subject: String(body['subject']),
          relation: String(body['relation']),
          object: String(body['object']),
        });
      } else if (kind === 'role_assignments') {
        facts.roles.push({
          user: String(body['user']),
          role: String(body['role']),
          resource_instance: String(body['resource_instance'] ?? ''),
        });
      }
      send(res, 200, { id: `${kind}-${Date.now()}`, ...body });
      return;
    }
    if (route === 'POST /allowed') {
      if (!isCheckInput(body)) {
        send(res, 422, { detail: 'Not a check request.' });
        return;
      }
      send(res, 200, { allow: decide(body) });
      return;
    }
    if (!Array.isArray(body) || !body.every(isCheckInput)) {
      send(res, 422, { detail: 'Not a list of check requests.' });
      return;
    }
    send(res, 200, { allow: body.map((input) => ({ allow: decide(input) })) });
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
    console.log(`Mock Permit (PDP and facts API) on http://127.0.0.1:${port}`);
  });
  process.on('SIGTERM', () => server.close());
}
