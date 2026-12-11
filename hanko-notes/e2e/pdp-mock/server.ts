/**
 * A stand-in for the Permit PDP and Permit API, for the end-to-end test only (e2e/compose.e2e.yml
 * runs it in place of the `pdp` service). It answers the calls the app makes and nothing else:
 *
 * - `POST /allowed` (permit.check), from the per-persona decisions in fixture.json, which follow
 *   scripts/policy.ts (test/pdp-fixture.test.ts compares them);
 * - `GET /v2/api-key/scope`, and the users.get, users.sync and roleAssignments.assign calls of
 *   /api/permit. users.sync tells it which Hanko user ID has which persona email.
 *
 * Any other request gets a 404 and a log line, so a new call the app makes fails the test.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

/** `owner`: allowed only on a note whose `owner` attribute is the user's key (Owned Notes). */
type Decision = 'allow' | 'deny' | 'owner';

interface Persona {
  role: string;
  decisions: Record<string, Decision>;
}

interface CheckInput {
  user?: { key?: unknown };
  action?: unknown;
  resource?: { type?: unknown; tenant?: unknown; attributes?: { owner?: unknown } };
}

const NOTES = 'notes';
const TENANT = 'default';
const PORT = 7000;
const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-project', environment_id: 'e2e-env' };
const USER_PATH = /^\/v2\/facts\/[^/]+\/[^/]+\/users\/([^/]+)$/;
const ROLE_ASSIGNMENTS_PATH = /^\/v2\/facts\/[^/]+\/[^/]+\/role_assignments$/;

const fixturePath = new URL('fixture.json', import.meta.url);
const personas = (
  JSON.parse(readFileSync(fixturePath, 'utf8')) as { personas: Record<string, Persona> }
).personas;

/** The users the app synced: Hanko user ID to email. */
const users = new Map<string, string | undefined>();

function decide(input: CheckInput): boolean {
  const key = input.user?.key;
  const action = input.action;
  const resource = input.resource;
  if (typeof key !== 'string' || typeof action !== 'string') return false;
  if (resource?.type !== NOTES || resource.tenant !== TENANT) return false;
  const email = users.get(key);
  const persona = email === undefined ? undefined : personas[email];
  const decision = persona?.decisions[action] ?? 'deny';
  if (decision === 'owner') return resource.attributes?.owner === key;
  return decision === 'allow';
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? undefined : (JSON.parse(text) as unknown);
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method ?? 'GET';
  const path = new URL(request.url ?? '/', 'http://pdp-mock').pathname;
  const userPath = USER_PATH.exec(path);

  if (method === 'GET' && (path === '/healthy' || path === '/ready')) {
    send(response, 200, { status: 'ok' });
  } else if (method === 'POST' && path === '/allowed') {
    const input = (await readBody(request)) as CheckInput;
    const allow = decide(input);
    const owner = input.resource?.attributes?.owner;
    console.log(
      `check ${String(input.user?.key)} ${String(input.action)} owner=${String(owner)}: ${allow}`,
    );
    send(response, 200, { allow });
  } else if (method === 'GET' && path === '/v2/api-key/scope') {
    send(response, 200, SCOPE);
  } else if (method === 'GET' && userPath !== null) {
    const key = decodeURIComponent(userPath[1] ?? '');
    if (users.has(key)) send(response, 200, { key, email: users.get(key) });
    else send(response, 404, { message: `The user ${key} does not exist.` });
  } else if (method === 'PUT' && userPath !== null) {
    const body = (await readBody(request)) as { key?: unknown; email?: unknown };
    const key = decodeURIComponent(userPath[1] ?? '');
    const email = typeof body.email === 'string' ? body.email : undefined;
    const created = !users.has(key);
    users.set(key, email);
    console.log(`users.sync ${key} ${String(email)}`);
    send(response, created ? 201 : 200, { key, email });
  } else if (method === 'POST' && ROLE_ASSIGNMENTS_PATH.test(path)) {
    const body = await readBody(request);
    console.log(`roleAssignments.assign ${JSON.stringify(body)}`);
    send(response, 201, body);
  } else {
    console.error(`Not part of the mock: ${method} ${path}`);
    send(response, 404, { message: `The PDP mock does not answer ${method} ${path}.` });
  }
}

createServer((request, response) => {
  handle(request, response).catch((error: unknown) => {
    console.error('%s %s failed:', request.method, request.url, error);
    send(response, 500, { message: String(error) });
  });
}).listen(PORT, () => {
  console.log(`PDP mock on port ${PORT}, personas: ${Object.keys(personas).join(', ')}`);
});
