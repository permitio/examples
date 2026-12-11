// A test-only stand-in for Permit, for the browser test (e2e/), which runs without a Permit
// account. One HTTP server answers both halves the app talks to:
// - the PDP's `POST /allowed`, deciding from this example's policy (setup/policy.ts) and the
//   demo users (shared/demo.ts), the same data the setup script writes to Permit;
// - the Permit API writes the app makes (users, role assignments, resource instances), which it
//   keeps in memory, so the instance roles the app assigns (ReBAC) decide later checks.
// It starts as Permit is right after the setup script has run. Never point a real deployment at
// it: it answers every caller and checks no API key.
// Run: node e2e/fake-permit.ts [port] (Playwright starts it; see playwright.config.ts).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PERSONAS } from '#shared/demo';
import { CONDITION_SET_RULES, CONDITION_SETS, ORDER_ROLES, TENANT_ROLES } from '#setup/policy';

interface CheckResource {
  type: string;
  key?: string;
  tenant?: string;
  attributes?: Record<string, unknown>;
}

interface CheckInput {
  user: { key: string };
  action: string;
  resource: CheckResource;
}

interface FakeUser {
  attributes: Record<string, unknown>;
  /** Tenant roles as `role@tenant`. */
  roles: Set<string>;
}

const users = new Map<string, FakeUser>();
/** Instance roles as `user|role|Resource:key`. */
const instanceRoles = new Set<string>();
const instances = new Set<string>();

for (const persona of PERSONAS) {
  users.set(persona.key, {
    attributes:
      persona.numberOfRides === undefined ? {} : { number_of_rides: persona.numberOfRides },
    roles: new Set(persona.roles.map(({ role, tenant }) => `${role}@${tenant}`)),
  });
}

type Comparison = Record<string, number>;

/**
 * Whether `subject` (`{ user, resource }` attributes) meets a condition set's conditions. Only the
 * shape and operator this example's policy uses are known; anything else fails loudly, so a policy
 * change that this stand-in cannot follow breaks the test instead of passing it.
 */
function meets(conditions: unknown, subject: Record<string, Record<string, unknown>>): boolean {
  const groups = (conditions as { allOf: Array<{ allOf: Array<Record<string, Comparison>> }> })
    .allOf;
  return groups.every((group) =>
    group.allOf.every((clause) =>
      Object.entries(clause).every(([path, comparison]) => {
        const [scope = '', attribute = ''] = path.split('.');
        const value = subject[scope]?.[attribute];
        const operators = Object.entries(comparison);
        const [operator, operand] = operators[0] ?? [];
        if (operators.length !== 1 || operator !== 'greater-than-equals') {
          throw new Error(`fake-permit: unsupported condition ${JSON.stringify(clause)}`);
        }
        return typeof value === 'number' && value >= (operand ?? 0);
      }),
    ),
  );
}

function conditionSet(key: string) {
  const set = CONDITION_SETS.find((candidate) => candidate.key === key);
  if (set === undefined) throw new Error(`fake-permit: unknown condition set ${key}`);
  return set;
}

/** Decides a check as the PDP would for this example's policy. */
function allowed({ user, action, resource }: CheckInput): boolean {
  const permission = `${resource.type}:${action}`;
  const tenant = resource.tenant ?? 'default';
  const known = users.get(user.key);
  const tenantRoles = TENANT_ROLES.filter((role) => known?.roles.has(`${role.key}@${tenant}`));

  // RBAC: a tenant role in the resource's city grants the permission on every resource there.
  const grants = (permissions: readonly string[]) => permissions.includes(permission);
  if (tenantRoles.some((role) => grants(role.permissions))) return true;

  // ReBAC: an instance role on this very resource, which the app assigned through the API.
  if (resource.key !== undefined) {
    const instance = `${resource.type}:${resource.key}`;
    const viaInstance = ORDER_ROLES.some(
      (role) =>
        resource.type === 'Order' &&
        instanceRoles.has(`${user.key}|${role.key}|${instance}`) &&
        (role.permissions ?? []).includes(action),
    );
    if (viaInstance) return true;
  }

  // ABAC: a user set (or a tenant role) granted the permission on a resource set.
  const subject = { user: known?.attributes ?? {}, resource: resource.attributes ?? {} };
  return CONDITION_SET_RULES.some((rule) => {
    if (rule.permission !== permission) return false;
    if (!meets(conditionSet(rule.resource_set).conditions, subject)) return false;
    if (rule.is_role === true) return tenantRoles.some((role) => role.key === rule.user_set);
    return meets(conditionSet(rule.user_set).conditions, subject);
  });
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

/** One API write. Answers 409 for a create that exists and 404 for a delete of what is not. */
function write(
  method: string,
  collection: string,
  id: string | undefined,
  body: Record<string, unknown>,
) {
  const key = String(body['key'] ?? '');
  const route = `${method} ${collection}${id === undefined ? '' : '/:id'}`;
  switch (route) {
    case 'POST users':
      if (users.has(key)) return 409;
      users.set(key, { attributes: {}, roles: new Set() });
      return 201;
    case 'PUT users/:id': {
      const roles = users.get(id ?? '')?.roles ?? new Set<string>();
      users.set(id ?? '', {
        attributes: (body['attributes'] as Record<string, unknown>) ?? {},
        roles,
      });
      return 200;
    }
    case 'DELETE users/:id':
      for (const entry of instanceRoles)
        if (entry.startsWith(`${id}|`)) instanceRoles.delete(entry);
      return users.delete(id ?? '') ? 204 : 404;
    case 'POST resource_instances': {
      const instance = `${String(body['resource'])}:${key}`;
      if (instances.has(instance)) return 409;
      instances.add(instance);
      return 201;
    }
    case 'DELETE resource_instances/:id':
      for (const entry of instanceRoles) if (entry.endsWith(`|${id}`)) instanceRoles.delete(entry);
      return instances.delete(id ?? '') ? 204 : 404;
    case 'POST role_assignments':
    case 'DELETE role_assignments': {
      const user = String(body['user']);
      const role = String(body['role']);
      const instance = body['resource_instance'];
      const roles = users.get(user)?.roles;
      if (roles === undefined) return 404;
      const entry = typeof instance === 'string' ? `${user}|${role}|${instance}` : undefined;
      const tenantRole = `${role}@${String(body['tenant'])}`;
      const has = entry === undefined ? roles.has(tenantRole) : instanceRoles.has(entry);
      if (method === 'POST') {
        if (has) return 409;
        if (entry === undefined) roles.add(tenantRole);
        else instanceRoles.add(entry);
        return 201;
      }
      if (!has) return 404;
      if (entry === undefined) roles.delete(tenantRole);
      else instanceRoles.delete(entry);
      return 204;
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
    if (status !== undefined)
      return reply(response, status, status >= 400 ? { error: 'fake' } : body);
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
