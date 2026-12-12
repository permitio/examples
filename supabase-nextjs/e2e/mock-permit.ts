/**
 * A stand-in for Permit in the browser test, so CI needs no Permit account. The Edge Functions,
 * which run in the Supabase CLI's containers, reach it at host.docker.internal: it answers the API
 * calls they make (the API key's scope, user sync, role assignments, resource instances) and the
 * PDP's `POST /allowed`. Decisions follow the policy in scripts/policy.ts: the `authenticated`
 * role's permissions, the `creator` role's permissions on its poll, and `vote` on polls whose
 * `createdBy` is someone else. Any other call answers 404 and is logged, so a new call the
 * functions make shows up in the test's log.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PERMIT_PORT } from '#e2e/env';
import { CREATOR_ROLE, RESOURCE } from '#functions/handlers';
import { AUTHENTICATED, CREATOR_PERMISSIONS, VOTE_RULE } from '#scripts/policy';

const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-proj', environment_id: 'e2e-env' };
const FACTS = '/v2/facts/[^/]+/[^/]+';
const USER_PATH = new RegExp(`^${FACTS}/users/([^/]+)$`);
const ROLE_ASSIGNMENTS_PATH = new RegExp(`^${FACTS}/role_assignments$`);
const INSTANCES_PATH = new RegExp(`^${FACTS}/resource_instances$`);

const users = new Set<string>();
/** Role assignments as `<user>|<role>|<resource instance or empty>`. */
const assignments = new Set<string>();
const instances = new Map<string, Record<string, unknown>>();

interface CheckInput {
  user?: { key?: unknown };
  action?: unknown;
  resource?: { type?: unknown; key?: unknown; attributes?: Record<string, unknown> };
}

function decide(input: CheckInput): boolean {
  const user = String(input.user?.key);
  const action = String(input.action);
  const type = String(input.resource?.type);
  const instance = `${type}:${String(input.resource?.key)}`;
  if (!users.has(user)) return false;

  const tenantRole = assignments.has(`${user}|${AUTHENTICATED.key}|`);
  if (tenantRole && (AUTHENTICATED.permissions ?? []).includes(`${type}:${action}`)) return true;

  if (
    type === RESOURCE &&
    assignments.has(`${user}|${CREATOR_ROLE}|${instance}`) &&
    CREATOR_PERMISSIONS.includes(action)
  ) {
    return true;
  }

  const createdBy = input.resource?.attributes?.['createdBy'];
  return (
    tenantRole &&
    `${type}:${action}` === VOTE_RULE.permission &&
    typeof createdBy === 'string' &&
    createdBy !== user
  );
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return body === '' ? {} : (JSON.parse(body) as Record<string, unknown>);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://mock').pathname;
  const route = `${req.method} ${path}`;

  if (route === 'GET /healthy') return send(res, 200, { status: 'ok' });
  if (route === 'GET /v2/api-key/scope') return send(res, 200, SCOPE);

  const user = USER_PATH.exec(path);
  if (req.method === 'PUT' && user !== null) {
    const key = decodeURIComponent(user[1] ?? '');
    users.add(key);
    console.info(`synced user ${key}`);
    return send(res, 200, { ...(await readJson(req)), key });
  }
  if (req.method === 'POST' && ROLE_ASSIGNMENTS_PATH.test(path)) {
    const body = await readJson(req);
    const assignment = `${String(body['user'])}|${String(body['role'])}|${String(body['resource_instance'] ?? '')}`;
    if (assignments.has(assignment)) return send(res, 409, { message: 'already assigned' });
    assignments.add(assignment);
    console.info(`assigned ${assignment}`);
    return send(res, 200, body);
  }
  if (req.method === 'POST' && INSTANCES_PATH.test(path)) {
    const body = await readJson(req);
    const key = `${String(body['resource'])}:${String(body['key'])}`;
    if (instances.has(key)) return send(res, 409, { message: 'already exists' });
    instances.set(key, body);
    console.info(`created instance ${key}`);
    return send(res, 200, body);
  }
  if (route === 'POST /allowed') {
    const input = (await readJson(req)) as CheckInput;
    const allow = decide(input);
    console.info(
      `allowed ${String(input.user?.key)} ${String(input.action)} ${String(input.resource?.key)} = ${allow}`,
    );
    return send(res, 200, { allow });
  }

  console.warn(`unhandled ${route}`);
  return send(res, 404, { message: `The Permit stand-in does not answer ${route}.` });
}

// All interfaces: the Edge Functions call in from Docker, through host.docker.internal.
createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    console.error(`${req.method} ${req.url} failed: ${String(error)}`);
    send(res, 500, { message: String(error) });
  });
}).listen(PERMIT_PORT, '0.0.0.0', () => {
  console.info(`Permit stand-in listening on :${PERMIT_PORT}`);
});
