/**
 * A stand-in for Permit's PDP, for the browser test only: CI has no Permit environment. It answers
 * the PDP endpoints the Permit SDK calls (`/allowed`, `/allowed/bulk`) from e2e/pdp-decisions.json,
 * and `/healthy` and `/ready` for whoever waits on it. Anything else is a 404, so a check the
 * fixture does not cover fails the test instead of passing by accident.
 *
 * Run: `node e2e/mock-pdp.ts` (MOCK_PDP_PORT, default 7767). It listens on 127.0.0.1 only.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

type Decisions = Record<string, Record<string, readonly string[]>>;

interface Check {
  user?: { key?: unknown; attributes?: Record<string, unknown> };
  action?: unknown;
  resource?: { type?: unknown; attributes?: Record<string, unknown> };
}

const RESOURCE_TYPE = 'Content_Item';

const { $comment: _comment, ...decisions } = JSON.parse(
  readFileSync(new URL('pdp-decisions.json', import.meta.url), 'utf8'),
) as Decisions;

class BadCheck extends Error {}

/** The fixture's answer for one check; throws BadCheck for a check it does not cover. */
function answer(check: Check): boolean {
  const botType = check.user?.attributes?.['botType'];
  const userKey = check.user?.key;
  const owner = check.resource?.attributes?.['owner'];
  const isPrivate = check.resource?.attributes?.['private'];
  if (check.resource?.type !== RESOURCE_TYPE)
    throw new BadCheck(`unexpected resource type ${String(check.resource?.type)}`);
  if (typeof botType !== 'string' || !(botType in decisions))
    throw new BadCheck(`no decisions for botType ${String(botType)}`);
  if (typeof userKey !== 'string' || typeof owner !== 'string' || typeof isPrivate !== 'boolean')
    throw new BadCheck('the check needs a user key and the item owner and private attributes');
  const item = `${owner === userKey ? 'own' : 'other'}-${isPrivate ? 'private' : 'public'}`;
  const allowed = decisions[botType]?.[item];
  if (allowed === undefined) throw new BadCheck(`no decisions for ${botType} on ${item}`);
  return allowed.includes(String(check.action));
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
  if (route === 'POST /allowed') return send(res, 200, { allow: answer(body as Check) });
  if (!Array.isArray(body)) return send(res, 400, { error: '/allowed/bulk takes an array' });
  send(res, 200, { allow: (body as Check[]).map((check) => ({ allow: answer(check) })) });
}

const port = Number(process.env['MOCK_PDP_PORT'] ?? '7767');
createServer((req, res) => {
  handle(req, res).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`mock PDP: ${req.method} ${req.url}: ${message}`);
    send(res, err instanceof BadCheck || err instanceof SyntaxError ? 400 : 500, {
      error: message,
    });
  });
}).listen(port, '127.0.0.1', () => {
  console.log(`Mock PDP listening on http://127.0.0.1:${port}`);
});
