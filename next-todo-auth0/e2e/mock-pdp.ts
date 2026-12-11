/**
 * A stand-in for the PDP in the browser test, so CI needs no Permit account. It answers `POST
 * /allowed`, the only PDP endpoint the app calls (`permit.check()`), from the role of each persona
 * in e2e/personas.ts and the role permissions setup writes (`ROLES` in scripts/policy.ts). Any
 * other request answers 404 and is logged, so a new kind of check fails the test loudly.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PDP_PORT } from '#e2e/env';
import { PERSONAS } from '#e2e/personas';
import { ROLES } from '#scripts/policy';
import { TENANT } from '@/lib/config';

interface CheckInput {
  user?: { key?: unknown };
  action?: unknown;
  resource?: { type?: unknown; tenant?: unknown };
}

/** What Permit decides for this input, given the persona's role in the default tenant. */
function decide(input: CheckInput): boolean {
  const persona = PERSONAS.find((candidate) => candidate.user.sub === input.user?.key);
  if (persona === undefined) return false;
  if ((input.resource?.tenant ?? TENANT) !== TENANT) return false;
  const role = ROLES.find((candidate) => candidate.key === persona.role);
  const permission = `${String(input.resource?.type)}:${String(input.action)}`;
  return role?.permissions?.includes(permission) ?? false;
}

async function readJson(req: IncomingMessage): Promise<CheckInput> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as CheckInput;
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
  if (req.method === 'POST' && req.url === '/allowed') {
    const input = await readJson(req);
    const allow = decide(input);
    console.log(
      `allowed ${String(input.user?.key)} ${String(input.action)} ${String(input.resource?.type)}` +
        ` = ${allow}`,
    );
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
