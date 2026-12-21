/**
 * Test only: a stand-in for both the PDP and Permit's API, for the browser test in CI, where there
 * is no Permit. It answers from `e2e/permit-fixture.json`, which holds what `setup` creates in
 * Permit and the decisions the example's policy gives for it.
 *
 * - PDP: `POST /allowed` and `POST /allowed/bulk`, the two calls the app's Permit SDK makes.
 * - API: the reads the app makes (`/v2/api-key/scope`, users, role assignments, resource instances).
 *   Every write under `/v2/` succeeds and changes nothing, so `setup` runs unchanged.
 *
 * Anything else answers 404 and is logged. Run with Node 24: `node e2e/mock-permit.ts`.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

interface FixtureUser {
  key: string;
  email: string;
  first_name: string;
  last_name: string;
  attributes: Record<string, unknown>;
}

interface FixtureAssignment {
  user: string;
  role: string;
  resource_instance?: string;
}

interface FixtureInstance {
  resource: string;
  key: string;
  attributes: Record<string, unknown>;
}

interface Fixture {
  users: FixtureUser[];
  roleAssignments: FixtureAssignment[];
  resourceInstances: FixtureInstance[];
  /** Per user key, the checks the policy allows, as `<action> <type>` or `<action> <type>:<key>`. */
  allowed: Record<string, string[]>;
}

interface CheckInput {
  user?: { key?: unknown };
  action?: unknown;
  resource?: { type?: unknown; key?: unknown };
}

const fixture = JSON.parse(
  readFileSync(new URL('permit-fixture.json', import.meta.url), 'utf8'),
) as Fixture;
const port = Number(process.env['MOCK_PERMIT_PORT'] ?? '7000');
const TENANT = 'default';
const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-project', environment_id: 'e2e-env' };
const FACTS = /^\/v2\/facts\/[^/]+\/[^/]+\/(?<collection>[a-z_]+)(?:\/(?<id>[^/]+))?$/;

function isAllowed(input: CheckInput): boolean {
  const user = input.user?.key;
  const type = input.resource?.type;
  const key = input.resource?.key;
  if (typeof user !== 'string' || typeof input.action !== 'string' || typeof type !== 'string') {
    return false;
  }
  const target = typeof key === 'string' && key !== '' ? `${type}:${key}` : type;
  return fixture.allowed[user]?.includes(`${input.action} ${target}`) ?? false;
}

function toUser(user: FixtureUser) {
  return { ...user, id: `id-${user.key}`, ...SCOPE, roles: [] };
}

function toAssignment(assignment: FixtureAssignment) {
  return { ...assignment, id: `${assignment.user}-${assignment.role}`, tenant: TENANT, ...SCOPE };
}

function listAssignments(query: URLSearchParams) {
  const filters: [string, keyof FixtureAssignment][] = [
    ['user', 'user'],
    ['role', 'role'],
    ['resource_instance', 'resource_instance'],
  ];
  return fixture.roleAssignments
    .filter((assignment) =>
      filters.every(([param, field]) => {
        const wanted = query.get(param);
        return wanted === null || assignment[field] === wanted;
      }),
    )
    .map(toAssignment);
}

/** The answer to a read of Permit's API, or undefined when the fixture has nothing for it. */
function read(url: URL): unknown {
  if (url.pathname === '/v2/api-key/scope') return SCOPE;
  const match = FACTS.exec(url.pathname)?.groups;
  const id = match?.['id'] === undefined ? undefined : decodeURIComponent(match['id']);
  switch (match?.['collection']) {
    case 'users': {
      const user = fixture.users.find((candidate) => candidate.key === id);
      return user === undefined ? undefined : toUser(user);
    }
    case 'role_assignments':
      return id === undefined ? listAssignments(url.searchParams) : undefined;
    case 'resource_instances': {
      const instance = fixture.resourceInstances.find(
        (candidate) => `${candidate.resource}:${candidate.key}` === id,
      );
      return instance === undefined ? undefined : { ...instance, tenant: TENANT, ...SCOPE };
    }
    default:
      return undefined;
  }
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? {} : (JSON.parse(text) as unknown);
}

function send(response: ServerResponse, status: number, body?: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(body === undefined ? undefined : JSON.stringify(body));
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<number> {
  const url = new URL(request.url ?? '/', 'http://mock');
  const method = request.method ?? 'GET';
  if (method === 'GET' && url.pathname === '/healthy') {
    send(response, 200, { status: 'ok' });
    return 200;
  }
  if (method === 'POST' && url.pathname === '/allowed') {
    send(response, 200, { allow: isAllowed((await readJson(request)) as CheckInput) });
    return 200;
  }
  if (method === 'POST' && url.pathname === '/allowed/bulk') {
    const inputs = await readJson(request);
    const checks = Array.isArray(inputs) ? (inputs as CheckInput[]) : [];
    send(response, 200, { allow: checks.map((input) => ({ allow: isAllowed(input) })) });
    return 200;
  }
  if (method === 'GET') {
    const body = read(url);
    if (body !== undefined) {
      send(response, 200, body);
      return 200;
    }
  } else if (url.pathname.startsWith('/v2/')) {
    const body = await readJson(request);
    send(response, 200, typeof body === 'object' && body !== null ? body : {});
    return 200;
  }
  send(response, 404, { message: `The mock has no answer for ${method} ${url.pathname}` });
  return 404;
}

const server = createServer((request, response) => {
  handle(request, response).then(
    (status) => console.log('%s %s %d', request.method, request.url, status),
    (error: unknown) => {
      console.error('%s %s failed:', request.method, request.url, error);
      if (!response.headersSent) send(response, 500, { message: 'The mock failed' });
    },
  );
});
server.listen(port, () => console.log(`Mock Permit (PDP and API) on port ${port}`));
