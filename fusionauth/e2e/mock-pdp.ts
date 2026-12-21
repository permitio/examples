import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

/**
 * A stand-in for Permit's PDP, for the browser test only (`e2e/compose.e2e.yml`). It answers the
 * one PDP endpoint the app calls, `POST /allowed`, from the decisions in `pdp-decisions.json`, so
 * the test needs no Permit account. Anything the fixture doesn't list is denied.
 */

export interface Decisions {
  tenant: string;
  /** By Permit user key (the FusionAuth user ID): the email, and the `resource:action` allowed. */
  users: Record<string, { email: string; allowed: string[] }>;
}

/** The parts of a `permit.check()` request the stand-in reads. */
interface CheckInput {
  user?: { key?: unknown };
  action?: unknown;
  resource?: { type?: unknown; tenant?: unknown };
}

export function loadDecisions(path = new URL('pdp-decisions.json', import.meta.url)): Decisions {
  return JSON.parse(readFileSync(path, 'utf8')) as Decisions;
}

/** The fixture's answer for one check: allowed only when it lists the user, tenant and action. */
export function decide(decisions: Decisions, input: CheckInput): boolean {
  const user = input.user?.key;
  const { type, tenant } = input.resource ?? {};
  if (typeof user !== 'string' || typeof input.action !== 'string' || typeof type !== 'string')
    return false;
  if (tenant !== decisions.tenant || !Object.hasOwn(decisions.users, user)) return false;
  return decisions.users[user]?.allowed.includes(`${type}:${input.action}`) ?? false;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createMockPdp(decisions: Decisions): Server {
  return createServer((req, res) => {
    if (req.method === 'GET' && (req.url === '/healthy' || req.url === '/ready')) {
      send(res, 200, { status: 'ok' });
      return;
    }
    if (req.method !== 'POST' || req.url !== '/allowed') {
      send(res, 404, { detail: `The mock PDP does not answer ${req.method} ${req.url}` });
      return;
    }
    readJson(req).then(
      (input) => {
        const allow = decide(decisions, input as CheckInput);
        console.info(`mock PDP: ${JSON.stringify(input)} -> ${allow}`);
        send(res, 200, { allow });
      },
      () => send(res, 400, { detail: 'Expected a JSON body.' }),
    );
  });
}

if (import.meta.main) {
  // As the container's PID 1, Node would otherwise ignore `docker compose down`'s SIGTERM.
  process.on('SIGTERM', () => process.exit(0));
  const port = Number(process.env['PORT'] ?? '7000');
  createMockPdp(loadDecisions()).listen(port, '0.0.0.0', () => {
    console.info(`Mock PDP on port ${port}, answering from pdp-decisions.json`);
  });
}
