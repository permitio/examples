import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { decisionKey, decisions } from '#e2e/decisions';
import { TENANT } from '#lib/model';
import { resourceInstances, roleAssignments, users } from '#lib/policy';

// Test only: Playwright starts this in place of Permit, and points the app's PERMIT_API_URL and
// PERMIT_PDP_URL at it. It answers the REST API calls lib/authorizer.ts makes from the demo data
// in lib/policy.ts, and the PDP's /allowed from the decisions in e2e/decisions.ts. A question
// with no decision there gets a 500, so a route that asks something new fails the test.

interface User {
  key: string;
  email: string;
  first_name: string;
  last_name: string;
  attributes: Record<string, unknown>;
}

interface Assignment {
  user: string;
  role: string;
  tenant: string;
  resource_instance?: string;
}

const SCOPE = { organization_id: 'org', project_id: 'project', environment_id: 'environment' };
const FACTS = /^\/v2\/facts\/[^/]+\/[^/]+\/(users|role_assignments)(?:\/([^/]+))?$/;

const allowed = new Map(decisions.map((decision) => [decisionKey(decision), decision.allow]));
const accounts = new Set(
  resourceInstances
    .filter((instance) => instance.resource === 'account')
    .map((instance) => `account:${instance.key}`),
);
const directory = new Map<string, User>(
  users.map((user) => [
    user.key,
    {
      key: user.key,
      email: user.email ?? user.key,
      first_name: user.first_name ?? '',
      last_name: user.last_name ?? '',
      attributes: { ...user.attributes },
    },
  ]),
);
const assignments: Assignment[] = roleAssignments.map((assignment) => ({
  user: assignment.user,
  role: assignment.role,
  tenant: assignment.tenant ?? TENANT,
  ...(assignment.resource_instance === undefined
    ? {}
    : { resource_instance: assignment.resource_instance }),
}));

function reply(res: ServerResponse, status: number, body?: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  const body: unknown = text === '' ? {} : JSON.parse(text);
  if (typeof body !== 'object' || body === null) throw new Error(`Not a JSON object: ${text}`);
  return Object.fromEntries(Object.entries(body));
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};
}

/** The decision key of a PDP `/allowed` request body, in the form e2e/decisions.ts uses. */
function questionOf(body: Record<string, unknown>): string {
  const resource = record(body['resource']);
  const key = text(resource['key']);
  const owner = text(record(resource['attributes'])['owner']);
  return decisionKey({
    user: text(record(body['user'])['key']) ?? '',
    action: text(body['action']) ?? '',
    resource: {
      type: text(resource['type']) ?? '',
      ...(key === undefined ? {} : { key }),
      ...(owner === undefined ? {} : { owner }),
    },
  });
}

function sameAssignment(a: Assignment, b: Record<string, unknown>): boolean {
  return (
    a.user === b['user'] && a.role === b['role'] && a.resource_instance === b['resource_instance']
  );
}

async function handleFacts(
  req: IncomingMessage,
  res: ServerResponse,
  [collection, key]: [string, string | undefined],
  query: URLSearchParams,
): Promise<void> {
  if (collection === 'users' && key !== undefined) {
    const user = directory.get(decodeURIComponent(key));
    if (user === undefined) return reply(res, 404, { detail: 'user not found' });
    if (req.method === 'GET') return reply(res, 200, user);
    if (req.method === 'PATCH') {
      const update = await readJson(req);
      if ('attributes' in update) user.attributes = record(update['attributes']);
      return reply(res, 200, user);
    }
  }
  if (collection === 'role_assignments' && key === undefined) {
    if (req.method === 'GET') {
      const filters = ['user', 'role', 'tenant'] as const;
      return reply(
        res,
        200,
        assignments.filter((a) =>
          filters.every((name) => !query.has(name) || query.get(name) === a[name]),
        ),
      );
    }
    const body = await readJson(req);
    const instance = text(body['resource_instance']);
    const user = text(body['user']);
    const role = text(body['role']);
    if (user === undefined || role === undefined) return reply(res, 422, { detail: 'bad body' });
    if (req.method === 'POST') {
      if (!directory.has(user) || (instance !== undefined && !accounts.has(instance))) {
        return reply(res, 404, { detail: 'not found' });
      }
      if (assignments.some((a) => sameAssignment(a, body))) {
        return reply(res, 409, { detail: 'already assigned' });
      }
      const created: Assignment = {
        user,
        role,
        tenant: text(body['tenant']) ?? TENANT,
        ...(instance === undefined ? {} : { resource_instance: instance }),
      };
      assignments.push(created);
      return reply(res, 200, created);
    }
    if (req.method === 'DELETE') {
      const index = assignments.findIndex((a) => sameAssignment(a, body));
      if (index === -1) return reply(res, 404, { detail: 'not assigned' });
      assignments.splice(index, 1);
      return reply(res, 204);
    }
  }
  unhandled(req, res);
}

function unhandled(req: IncomingMessage, res: ServerResponse): void {
  console.error(`mock-permit: no handler for ${req.method ?? ''} ${req.url ?? ''}`);
  reply(res, 404, { detail: 'the mock Permit does not serve this route' });
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://mock-permit');
  if (req.method === 'GET' && url.pathname === '/healthy') return reply(res, 200, { ok: true });
  if (req.method === 'GET' && url.pathname === '/v2/api-key/scope') return reply(res, 200, SCOPE);
  if (req.method === 'POST' && url.pathname === '/allowed') {
    const question = questionOf(await readJson(req));
    const allow = allowed.get(question);
    if (allow === undefined) {
      console.error(`mock-permit: no decision in e2e/decisions.ts for ${question}`);
      return reply(res, 500, { detail: `no fixture decision for ${question}` });
    }
    return reply(res, 200, { allow });
  }
  const facts = FACTS.exec(url.pathname);
  if (facts?.[1] !== undefined) {
    return handleFacts(req, res, [facts[1], facts[2]], url.searchParams);
  }
  unhandled(req, res);
}

const port = Number(process.env['MOCK_PERMIT_PORT'] ?? '7957');
createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    console.error('mock-permit: %s %s failed:', req.method ?? '', req.url ?? '', error);
    reply(res, 500, { detail: String(error) });
  });
}).listen(port, '127.0.0.1', () => {
  console.log(`mock-permit listening on http://127.0.0.1:${port}`);
});
