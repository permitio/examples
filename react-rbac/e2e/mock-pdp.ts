// A stand-in for Permit's PDP, for the browser tests only: it answers the two PDP endpoints the
// permission service's permitio client calls from the table in e2e/pdp-decisions.ts, so the tests
// need neither a Permit account nor the PDP container. playwright.config.ts starts it; the example
// never does.
// Run: node e2e/mock-pdp.ts (PORT, default 7766).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { TENANT } from '#app/permissions';
import { isAllowed } from '#e2e/pdp-decisions';

/** The part of a permitio check request (`buildCheckInput`) that the decision depends on. */
interface CheckInput {
  user: { key: string };
  action: string;
  resource: { type: string; tenant?: string };
}

const isCheckInput = (value: unknown): value is CheckInput => {
  const input = value as Partial<CheckInput> | null;
  return (
    typeof input?.user?.key === 'string' &&
    typeof input.action === 'string' &&
    typeof input.resource?.type === 'string'
  );
};

/** Like the real PDP, a user's roles count only in the tenant they were assigned in. */
const decide = ({ user, action, resource }: CheckInput) =>
  (resource.tenant ?? TENANT) === TENANT && isAllowed(user.key, action, resource.type);

async function readJson(req: IncomingMessage): Promise<unknown> {
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return JSON.parse(body);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const route = `${req.method} ${req.url}`;
  if (route === 'GET /healthy' || route === 'GET /ready') {
    send(res, 200, { status: 'ok' });
    return;
  }
  if (route !== 'POST /allowed' && route !== 'POST /allowed/bulk') {
    // Fail loudly, so a new kind of check in the app shows up as a test failure, not a deny.
    console.error(`mock PDP: no route ${route}`);
    send(res, 404, { detail: `The mock PDP does not answer ${route}.` });
    return;
  }
  if (!req.headers.authorization?.startsWith('Bearer ')) {
    send(res, 401, { detail: 'Missing the Bearer token the SDK sends.' });
    return;
  }
  const body = await readJson(req);
  if (route === 'POST /allowed') {
    if (!isCheckInput(body)) {
      send(res, 422, { detail: 'Not a check request.' });
      return;
    }
    send(res, 200, { allow: decide(body) });
    return;
  }
  if (!Array.isArray(body) || !body.every(isCheckInput)) {
    send(res, 422, { detail: 'Not a list of check requests.' });
    return;
  }
  send(res, 200, { allow: body.map((input) => ({ allow: decide(input) })) });
}

export function createMockPdp(): Server {
  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error('mock PDP: %s %s failed:', req.method, req.url, error);
      send(res, 400, { detail: 'The request body is not valid JSON.' });
    });
  });
}

if (import.meta.main) {
  const port = Number(process.env['PORT'] || 7766);
  const server = createMockPdp().listen(port, '127.0.0.1', () => {
    console.log(`Mock PDP on http://127.0.0.1:${port}`);
  });
  process.on('SIGTERM', () => server.close());
}
