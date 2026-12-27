// A stand-in for the Permit PDP and API, for the end-to-end test only: CI has no Permit. It answers
// the calls the app makes (the API key's scope, `POST /allowed`, and the data writes the SDK sends
// through the PDP's /facts endpoints), keeps those writes in memory, and decides each check with
// policy.json, which mirrors main.tf. Any other call gets a 404, so a new call fails the test.
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

type Actions = Record<string, string[]>;

interface Policy {
  roles: Record<string, Actions>;
  ownResource: Record<string, Actions>;
  instanceRoles: Record<string, Actions>;
  derivations: {
    parentType: string;
    parentRole: string;
    relation: string;
    childType: string;
    childRole: string;
  }[];
}

interface Check {
  user?: { key?: string };
  action?: string;
  resource?: { type?: string; key?: string; attributes?: Record<string, unknown> };
}

type Json = Record<string, unknown>;

const policy = JSON.parse(readFileSync(new URL('policy.json', import.meta.url), 'utf8')) as Policy;
const port = Number(process.env['PORT'] ?? '7000');
const id = '00000000-0000-4000-8000-000000000000';
const time = '2026-01-01T00:00:00+00:00';

const userRoles = new Map<string, Set<string>>();
const instances = new Map<string, Json>();
const instanceRoles: { user: string; role: string; instance: string }[] = [];
const tuples: { subject: string; relation: string; object: string }[] = [];

function allows(actions: Actions | undefined, type: string, action: string): boolean {
  return (actions?.[type] ?? []).includes(action);
}

/** The user's roles on one instance (`type:key`): assigned, and derived through relations. */
function rolesOn(user: string, instance: string): string[] {
  const roles = instanceRoles.filter((r) => r.user === user && r.instance === instance);
  const found = roles.map((r) => r.role);
  for (const derivation of policy.derivations) {
    if (!instance.startsWith(`${derivation.childType}:`)) {
      continue;
    }
    for (const tuple of tuples) {
      const linked =
        tuple.object === instance &&
        tuple.relation === derivation.relation &&
        tuple.subject.startsWith(`${derivation.parentType}:`);
      if (linked && rolesOn(user, tuple.subject).includes(derivation.parentRole)) {
        found.push(derivation.childRole);
      }
    }
  }
  return found;
}

function decide(check: Check): boolean {
  const user = check.user?.key ?? '';
  const action = check.action ?? '';
  const type = check.resource?.type ?? '';
  const key = check.resource?.key;
  const isOwn = check.resource?.attributes?.['author'] === user;
  for (const role of userRoles.get(user) ?? []) {
    if (allows(policy.roles[role], type, action)) {
      return true;
    }
    if (isOwn && allows(policy.ownResource[role], type, action)) {
      return true;
    }
  }
  if (key === undefined) {
    return false;
  }
  const permissions = policy.instanceRoles[type] ?? {};
  return rolesOn(user, `${type}:${key}`).some((role) => (permissions[role] ?? []).includes(action));
}

function deleteInstance(instance: string): void {
  instances.delete(instance);
  for (let i = instanceRoles.length - 1; i >= 0; i--) {
    if (instanceRoles[i]?.instance === instance) {
      instanceRoles.splice(i, 1);
    }
  }
  for (let i = tuples.length - 1; i >= 0; i--) {
    if (tuples[i]?.subject === instance || tuples[i]?.object === instance) {
      tuples.splice(i, 1);
    }
  }
}

function send(res: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    res.writeHead(status).end();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Json> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw === '' ? {} : (JSON.parse(raw) as Json);
}

function text(body: Json, field: string): string {
  const value = body[field];
  if (typeof value !== 'string') {
    throw new Error(`expected a string "${field}" in ${JSON.stringify(body)}`);
  }
  return value;
}

/** What Permit answers for an object it stored: the request's fields, and the ones it adds. */
function stored(request: Json, references: string[]): Json {
  return {
    id,
    organization_id: id,
    project_id: id,
    environment_id: id,
    created_at: time,
    updated_at: time,
    ...Object.fromEntries(references.map((reference) => [`${reference}_id`, id])),
    ...request,
  };
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://mock');
  const path = url.pathname;
  const method = req.method ?? 'GET';
  const body = await readJson(req);
  const userRolesPath = /^\/facts\/users\/([^/]+)\/roles$/.exec(path);
  const userPath = /^\/facts\/users\/([^/]+)$/.exec(path);
  const instancePath = /^\/facts\/resource_instances\/(.+)$/.exec(path);

  if (method === 'GET' && path === '/healthy') {
    send(res, 200, { status: 'ok' });
  } else if (method === 'GET' && path === '/v2/api-key/scope') {
    send(res, 200, { organization_id: 'org', project_id: 'proj', environment_id: 'env' });
  } else if (method === 'POST' && path === '/allowed') {
    const allow = decide(body as Check);
    console.log(`check ${JSON.stringify(body)} -> ${allow}`);
    send(res, 200, { allow });
  } else if (method === 'PUT' && userPath) {
    send(res, 201, stored(body, []));
  } else if (method === 'POST' && userRolesPath) {
    const user = decodeURIComponent(userRolesPath[1] ?? '');
    const roles = userRoles.get(user) ?? new Set<string>();
    roles.add(text(body, 'role'));
    userRoles.set(user, roles);
    send(res, 200, stored({ ...body, user }, ['user', 'role', 'tenant']));
  } else if (method === 'GET' && path === '/facts/resource_instances') {
    const page = Number(url.searchParams.get('page') ?? '1');
    const perPage = Number(url.searchParams.get('per_page') ?? '100');
    send(res, 200, [...instances.values()].slice((page - 1) * perPage, page * perPage));
  } else if (method === 'POST' && path === '/facts/resource_instances') {
    const instance = stored(body, ['resource', 'tenant']);
    instances.set(`${text(body, 'resource')}:${text(body, 'key')}`, instance);
    send(res, 200, instance);
  } else if (method === 'DELETE' && instancePath) {
    deleteInstance(decodeURIComponent(instancePath[1] ?? ''));
    send(res, 204);
  } else if (method === 'POST' && path === '/facts/role_assignments') {
    const instance = text(body, 'resource_instance');
    instanceRoles.push({ user: text(body, 'user'), role: text(body, 'role'), instance });
    send(res, 200, stored(body, ['user', 'role', 'tenant', 'resource_instance']));
  } else if (method === 'POST' && path === '/facts/relationship_tuples') {
    const tuple = {
      subject: text(body, 'subject'),
      relation: text(body, 'relation'),
      object: text(body, 'object'),
    };
    tuples.push(tuple);
    send(res, 200, stored(body, ['subject', 'relation', 'object', 'tenant']));
  } else {
    console.error(`not mocked: ${method} ${path}`);
    send(res, 404, { detail: `not mocked: ${method} ${path}` });
  }
}

createServer((req, res) => {
  route(req, res).catch((error: unknown) => {
    console.error('%s %s failed:', req.method, req.url, error);
    send(res, 500, { detail: String(error) });
  });
}).listen(port, '0.0.0.0', () => {
  console.log(`mock PDP listening on ${port}`);
});
