/**
 * A stand-in for the PDP in the browser tests, so CI needs no Permit account. It answers `POST
 * /allowed`, the only PDP endpoint the app calls (`permit.check()`), from the role permissions
 * setup writes (`ROLES` in scripts/policy.ts) and the role the test gives the user. `PUT /e2e/mode`
 * sets that role, as changing it in Permit's Directory would, or makes checks fail. Any other
 * request answers 404 and is logged, so a new kind of check fails the test loudly.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { RESOURCE, TENANT } from '@/lib/config';
import { PDP_PORT, type PdpMode } from '#e2e/env';
import { ROLES } from '#scripts/policy';
import user from '@/utils/user.json';

const MODES: readonly PdpMode[] = ['admin', 'employee', 'no-role', 'error'];
let mode: PdpMode = 'employee';

interface CheckInput {
  user?: { key?: unknown };
  action?: unknown;
  resource?: { type?: unknown; tenant?: unknown };
}

/** What Permit decides for this input, given the user's role in blog-tenant. */
function decide(input: CheckInput): boolean {
  if (input.user?.key !== user.key || input.resource?.tenant !== TENANT) return false;
  if (input.resource.type !== RESOURCE) return false;
  const role = ROLES.find((candidate) => candidate.key === mode);
  return role?.permissions?.includes(`${RESOURCE}:${String(input.action)}`) ?? false;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function send(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === 'GET' && req.url === '/healthy') {
    send(res, 200, { status: 'ok' });
    return;
  }
  if (req.method === 'PUT' && req.url === '/e2e/mode') {
    const body = (await readJson(req)) as { mode?: unknown };
    const next = MODES.find((candidate) => candidate === body.mode);
    if (next === undefined) {
      send(res, 400, { detail: `mode must be one of ${MODES.join(', ')}` });
      return;
    }
    mode = next;
    console.log(`mode = ${mode}`);
    send(res, 200, { mode });
    return;
  }
  if (req.method === 'POST' && req.url === '/allowed') {
    const input = (await readJson(req)) as CheckInput;
    if (mode === 'error') {
      send(res, 500, { detail: 'mock PDP failure' });
      return;
    }
    const allow = decide(input);
    console.log(`allowed ${String(input.user?.key)} ${String(input.action)} = ${allow} (${mode})`);
    send(res, 200, { allow });
    return;
  }
  console.error(`mock PDP has no answer for ${req.method} ${req.url}`);
  send(res, 404, { detail: 'not implemented by the mock PDP' });
}

createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    console.error(`mock PDP failed on ${req.method} ${req.url}: ${String(error)}`);
    send(res, 500, { detail: 'mock PDP error' });
  });
}).listen(PDP_PORT, '127.0.0.1', () => {
  console.log(`mock PDP listening on 127.0.0.1:${PDP_PORT}`);
});
