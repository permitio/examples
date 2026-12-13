// A test-only stand-in for Permit, for the browser test (e2e/), which runs without a Permit
// account. One HTTP server answers both halves the app talks to:
// - the PDP's `POST /allowed`, deciding from this example's roles (setup/policy.ts) and the demo
//   users' roles per city (shared/demo.ts), the same data the setup script writes to Permit;
// - the Permit API writes the app makes (user syncs, role assignments), which it keeps in memory,
//   so a role granted in the Manage dialog decides later checks.
// It starts as Permit is right after the setup script has run. Never point a real deployment at
// it: it answers every caller and checks no API key.
// Run: node e2e/fake-permit.ts [port] (Playwright starts it; see playwright.config.ts).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PERSONAS } from '#shared/demo';
import { ROLE_PERMISSIONS } from '#setup/policy';

interface CheckInput {
  user: { key: string };
  action: string;
  resource: { type: string; tenant?: string };
}

/** Each user's roles, as `role@tenant`. */
const users = new Map<string, Set<string>>();
for (const persona of PERSONAS) {
  users.set(persona.key, new Set(persona.roles.map(({ role, tenant }) => `${role}@${tenant}`)));
}

/** Decides a check as the PDP would: a role in the resource's tenant that grants the action. */
function allowed({ user, action, resource }: CheckInput): boolean {
  const roles = users.get(user.key);
  const permission = `${resource.type}:${action}`;
  const tenant = resource.tenant ?? 'default';
  return ROLE_PERMISSIONS.some(
    (role) =>
      roles?.has(`${role.key}@${tenant}`) === true &&
      role.permissions.some((granted) => granted === permission),
  );
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of request) text += String(chunk);
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
}

function reply(response: ServerResponse, status: number, body: unknown = {}): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

const FACTS = /^\/v2\/facts\/[^/]+\/[^/]+\/(?<collection>[a-z_]+)(?:\/(?<id>[^/]+))?$/;

/** One API write. Answers 409 for an assignment that exists and 404 for one that does not. */
function write(
  method: string,
  collection: string,
  id: string | undefined,
  body: Record<string, unknown>,
) {
  const route = `${method} ${collection}${id === undefined ? '' : '/:id'}`;
  switch (route) {
    case 'PUT users/:id':
      if (!users.has(id ?? '')) users.set(id ?? '', new Set());
      return 200;
    case 'POST role_assignments':
    case 'DELETE role_assignments': {
      const roles = users.get(String(body['user']));
      if (roles === undefined) return 404;
      const entry = `${String(body['role'])}@${String(body['tenant'])}`;
      if (method === 'POST') {
        if (roles.has(entry)) return 409;
        roles.add(entry);
        return 201;
      }
      return roles.delete(entry) ? 204 : 404;
    }
    default:
      return undefined;
  }
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method ?? 'GET';
  const path = new URL(request.url ?? '/', 'http://fake-permit').pathname;
  const body = await readJson(request);

  if (method === 'GET' && path === '/healthy') return reply(response, 200, { status: 'ok' });
  if (method === 'POST' && path === '/allowed') {
    return reply(response, 200, { allow: allowed(body as unknown as CheckInput) });
  }
  if (method === 'GET' && path === '/v2/api-key/scope') {
    return reply(response, 200, {
      organization_id: 'fake-org',
      project_id: 'fake-project',
      environment_id: 'fake-env',
    });
  }
  const facts = FACTS.exec(path)?.groups;
  if (facts?.['collection'] !== undefined) {
    const id = facts['id'] === undefined ? undefined : decodeURIComponent(facts['id']);
    const status = write(method, facts['collection'], id, body);
    if (status !== undefined) {
      return reply(response, status, status >= 400 ? { error: 'fake' } : body);
    }
  }
  // A call the app makes that this stand-in does not know: fail it, and say so in the test log.
  console.error(`fake-permit: no answer for ${method} ${path}`);
  reply(response, 501, { error: `fake-permit does not implement ${method} ${path}` });
}

const port = Number(process.argv[2] ?? 7766);
createServer((request, response) => {
  handle(request, response).catch((error: unknown) => {
    console.error('fake-permit:', error);
    reply(response, 500, { error: String(error) });
  });
}).listen(port, '127.0.0.1', () => console.log(`fake-permit listening on 127.0.0.1:${port}`));
