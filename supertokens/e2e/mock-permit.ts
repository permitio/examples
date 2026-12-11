import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

/**
 * A stand-in for Permit in the end-to-end test, run by e2e/compose.e2e.yml only. It answers the few
 * calls the app makes: the REST API calls of sign-up (the API key's scope, the user, its role
 * assignment) and the PDP's `/allowed`. A decision comes from permit-decisions.json, from the role
 * sign-up assigned to the user; a user with no role is denied. The test unassigns a role with the
 * API's own `DELETE role_assignments` to see the denied notice. Any other call answers 404 and is
 * logged, so a new call the app makes shows up in the test's log.
 */

type Decisions = Record<string, string[]>;

const decisions = JSON.parse(
  readFileSync(new URL('permit-decisions.json', import.meta.url), 'utf8'),
) as Decisions;

/** The role of each user, keyed by `<tenant>/<user key>`. */
const roles = new Map<string, string>();

const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-proj', environment_id: 'e2e-env' };
const USER_PATH = /^\/v2\/facts\/[^/]+\/[^/]+\/users\/([^/]+)$/;
const ROLE_ASSIGNMENTS_PATH = /^\/v2\/facts\/[^/]+\/[^/]+\/role_assignments$/;

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return body === '' ? {} : (JSON.parse(body) as Record<string, unknown>);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function isAllowed(input: Record<string, unknown>): boolean {
  const user = input['user'] as { key?: string } | undefined;
  const resource = input['resource'] as { type?: string; tenant?: string } | undefined;
  const role = roles.get(`${resource?.tenant}/${user?.key}`);
  if (role === undefined) return false;
  return (decisions[role] ?? []).includes(`${resource?.type}:${String(input['action'])}`);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://mock').pathname;
  const route = `${req.method} ${path}`;

  if (route === 'GET /healthy' || route === 'GET /ready') return send(res, 200, { status: 'ok' });
  if (route === 'GET /v2/api-key/scope') return send(res, 200, SCOPE);

  const user = USER_PATH.exec(path);
  if (req.method === 'PUT' && user !== null) {
    const body = await readJson(req);
    return send(res, 200, { ...body, key: decodeURIComponent(user[1] ?? '') });
  }
  if (ROLE_ASSIGNMENTS_PATH.test(path) && (req.method === 'POST' || req.method === 'DELETE')) {
    const body = await readJson(req);
    const assignment = `${String(body['tenant'])}/${String(body['user'])}`;
    if (req.method === 'POST') roles.set(assignment, String(body['role']));
    else roles.delete(assignment);
    console.info(`${req.method} role ${String(body['role'])}: ${assignment}`);
    return send(res, 200, body);
  }
  if (route === 'POST /allowed') {
    const input = await readJson(req);
    const allow = isAllowed(input);
    console.info(`allowed ${JSON.stringify(input['user'])} ${String(input['action'])} = ${allow}`);
    return send(res, 200, { allow });
  }

  console.warn(`unhandled ${route}`);
  return send(res, 404, { message: `The Permit stand-in does not answer ${route}.` });
}

createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    console.error(`${req.method} ${req.url} failed: ${String(error)}`);
    send(res, 500, { message: String(error) });
  });
}).listen(7000, () => console.info('Permit stand-in listening on :7000'));
