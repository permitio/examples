/**
 * A stand-in for Permit's PDP, so the tests need no Permit account. It answers the endpoints the
 * Permit SDK calls (`/allowed`, `/allowed/bulk`) with `decide` from src/policy.ts, which the real
 * PDP agrees with once setup has written the policy (setup checks that), and `/healthy` for whoever
 * waits on it. Anything else is a 404, so a new SDK call fails the test instead of passing.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { decide } from '#src/policy';

class BadCheck extends Error {}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The policy's answer for one check input; throws BadCheck for an input the SDK never sends. */
function answer(check: unknown): boolean {
  if (!isObject(check) || !isObject(check['user']) || !isObject(check['resource']))
    throw new BadCheck('a check needs user, action and resource');
  const { key } = check['user'];
  const { type, attributes = {} } = check['resource'];
  const action = check['action'];
  if (typeof key !== 'string' || typeof action !== 'string' || typeof type !== 'string')
    throw new BadCheck('a check needs a user key, an action and a resource type');
  if (!isObject(attributes)) throw new BadCheck('resource attributes must be an object');
  return decide(key, action, { type, attributes });
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const route = `${req.method} ${req.url}`;
  if (route === 'GET /healthy' || route === 'GET /ready') return send(res, 200, { status: 'ok' });
  if (route !== 'POST /allowed' && route !== 'POST /allowed/bulk')
    return send(res, 404, { error: `the mock PDP does not serve ${route}` });
  if (!req.headers.authorization?.startsWith('Bearer '))
    return send(res, 401, { error: 'missing the Bearer token the SDK sends' });
  const body = await readJson(req);
  if (route === 'POST /allowed') return send(res, 200, { allow: answer(body) });
  if (!Array.isArray(body)) return send(res, 400, { error: '/allowed/bulk takes an array' });
  send(res, 200, { allow: body.map((check) => ({ allow: answer(check) })) });
}

export function createMockPdp(): Server {
  return createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`mock PDP: ${req.method} ${req.url}: ${message}`);
      send(res, err instanceof BadCheck || err instanceof SyntaxError ? 400 : 500, {
        error: message,
      });
    });
  });
}
