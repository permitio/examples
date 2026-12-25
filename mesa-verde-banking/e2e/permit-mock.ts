import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';

/**
 * A test-only stand-in for the PDP, the few Permit API calls the app makes and the User Management
 * element, for the visual smoke test in CI, where there is no Permit. The decisions follow main.tf:
 * role permissions from `permit-fixture.json`, and the condition set rules (amount limits,
 * Safe/Unsafe/Strong_Auth owners) below. It runs with Node's own TypeScript support (`node
 * e2e/permit-mock.ts`), so it imports only Node built-ins. Transactions the app records are kept in
 * memory, so a sent transfer shows up.
 */

interface FixtureUser {
  key: string;
  country?: string;
  /** Account role per tenant. */
  roles: Record<string, string>;
}

interface FixtureTransaction {
  id: string;
  tenant: string;
  sender?: string;
  receiver?: string;
  attributes: Record<string, unknown>;
}

interface Fixture {
  scope: { organization_id: string; project_id: string; environment_id: string };
  roles: Record<string, string[]>;
  users: FixtureUser[];
  transactions: FixtureTransaction[];
}

interface CheckInput {
  user: string | { key: string; attributes?: Record<string, unknown> };
  action: string;
  resource: { type: string; key?: string; tenant?: string; attributes?: Record<string, unknown> };
}

const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, 'permit-fixture.json'), 'utf8'),
) as Fixture;
const users = new Map(fixture.users.map((user) => [user.key, user]));
const transactions = new Map(fixture.transactions.map((row) => [row.id, { ...row }]));
const { scope } = fixture;
/** Where the browser reaches this server. */
const [, , browserUrl = 'http://localhost:7000'] = process.argv;
const SMALL_AMOUNT_LIMIT = 1000;
const TIMESTAMP = '2026-01-01T00:00:00.000Z';

/** Accounts are the tenants whose AccountOwner the fixture names; each is named after its owner. */
const tenants = new Map(
  fixture.users.flatMap((user) =>
    Object.entries(user.roles)
      .filter(([, role]) => role === 'AccountOwner')
      .map(([tenant]) => [tenant, user.key] as const),
  ),
);

function isSmall(attributes: Record<string, unknown> | undefined): boolean {
  const amount = attributes?.['amount'];
  return typeof amount === 'number' && amount <= SMALL_AMOUNT_LIMIT;
}

/** One decision, as the PDP would make it from main.tf. */
function decide({ user, action, resource }: CheckInput): boolean {
  const key = typeof user === 'string' ? user : user.key;
  const attributes = typeof user === 'string' ? {} : (user.attributes ?? {});
  const known = users.get(key);
  const role = known?.roles[resource.tenant ?? 'default'];
  if (known === undefined || role === undefined) return false;
  const permission = `${resource.type}:${action}`;
  if (fixture.roles[role]?.includes(permission)) return true;
  const small = isSmall(resource.attributes);
  // beneficiary_small_wire and beneficiary_small_transactions
  if (role === 'AccountBeneficiary') {
    return (permission === 'Wire_Transfer:create' || permission === 'Transaction:create') && small;
  }
  if (role !== 'AccountOwner' || permission !== 'Transaction:create') return false;
  const location = attributes['location'];
  // Strong_Auth_Owners, then Safe_Owners: any amount. Unsafe_Owners: small amounts only.
  if (attributes['strongAuth'] === true) return true;
  if (location === undefined || known.country === undefined) return false;
  return location === known.country || small;
}

function userRead(user: FixtureUser) {
  return {
    ...scope,
    id: user.key,
    key: user.key,
    email: user.key,
    attributes: user.country === undefined ? {} : { country: user.country },
    associated_tenants: Object.entries(user.roles).map(([tenant, role]) => ({
      tenant,
      roles: [role],
      status: 'active',
    })),
    roles: [],
    created_at: TIMESTAMP,
    updated_at: TIMESTAMP,
  };
}

function tenantRead(key: string, owner: string) {
  return {
    ...scope,
    id: key,
    key,
    name: owner,
    attributes: {},
    created_at: TIMESTAMP,
    updated_at: TIMESTAMP,
    last_action_at: TIMESTAMP,
  };
}

function page<T>(data: T[]) {
  return { data, total_count: data.length, page_count: 1 };
}

/** getUserPermissions for Transaction: the instances the user is the Sender or Receiver of. */
function transactionPermissions(userKey: string) {
  const entries: Record<string, unknown> = {};
  for (const row of transactions.values()) {
    const roles = [
      ...(row.sender === userKey ? ['Sender'] : []),
      ...(row.receiver === userKey ? ['Receiver'] : []),
    ];
    if (roles.length === 0) continue;
    entries[`Transaction:${row.id}`] = {
      tenant: { key: row.tenant, attributes: {} },
      resource: { key: row.id, type: 'Transaction', attributes: row.attributes },
      permissions: ['Transaction:list'],
      roles,
    };
  }
  return entries;
}

function readBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(text === '' ? undefined : JSON.parse(text));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    request.on('error', reject);
  });
}

type Reply = [status: number, body: unknown];

const FACTS = /^\/v2\/facts\/[^/]+\/[^/]+(\/.*)$/;

function factsReply(method: string, path: string, query: URLSearchParams, body: unknown): Reply {
  const search = query.get('search') ?? '';
  const firstPage = (query.get('page') ?? '1') === '1';
  if (method === 'GET' && path === '/users') {
    const found = [...users.values()].filter(({ key }) => key.includes(search));
    return [200, page(firstPage ? found.map(userRead) : [])];
  }
  if (method === 'GET' && path === '/tenants') {
    const found = [...tenants].filter(([key, owner]) => `${key} ${owner}`.includes(search));
    return [200, firstPage ? found.map(([key, owner]) => tenantRead(key, owner)) : []];
  }
  const tenantPath = /^\/tenants\/([^/]+)(\/users)?$/.exec(path);
  if (method === 'GET' && tenantPath !== null) {
    const key = decodeURIComponent(tenantPath[1] ?? '');
    const owner = tenants.get(key);
    if (owner === undefined) return [404, { error: `No tenant ${key}` }];
    if (tenantPath[2] === undefined) return [200, tenantRead(key, owner)];
    const role = query.get('role');
    const members = [...users.values()].filter(
      (user) => user.roles[key] !== undefined && (role === null || user.roles[key] === role),
    );
    return [200, page(members.map(userRead))];
  }
  const write = (body ?? {}) as Record<string, unknown>;
  if (method === 'POST' && path === '/resource_instances') {
    const id = String(write['key']);
    if (write['resource'] === 'Transaction') {
      const attributes = (write['attributes'] ?? {}) as Record<string, unknown>;
      transactions.set(id, { id, tenant: String(write['tenant']), attributes });
    }
    return [200, { ...scope, ...write, id, created_at: TIMESTAMP, updated_at: TIMESTAMP }];
  }
  if (method === 'POST' && path === '/role_assignments') {
    const instance = /^Transaction:(.+)$/.exec(String(write['resource_instance'] ?? ''));
    const row = instance === null ? undefined : transactions.get(instance[1] ?? '');
    if (row !== undefined && write['role'] === 'Sender') row.sender = String(write['user']);
    if (row !== undefined && write['role'] === 'Receiver') row.receiver = String(write['user']);
    return [200, { ...scope, ...write, id: 'e2e-assignment', created_at: TIMESTAMP }];
  }
  return [404, { error: `The mock does not answer ${method} ${path}` }];
}

async function reply(request: IncomingMessage): Promise<Reply> {
  const url = new URL(request.url ?? '/', 'http://mock');
  const method = request.method ?? 'GET';
  const body = method === 'GET' ? undefined : await readBody(request);
  if (method === 'GET' && url.pathname === '/v2/api-key/scope') return [200, scope];
  if (method === 'POST' && url.pathname === '/allowed') {
    return [200, { allow: decide(body as CheckInput) }];
  }
  if (method === 'POST' && url.pathname === '/allowed/bulk') {
    return [200, { allow: (body as CheckInput[]).map((check) => ({ allow: decide(check) })) }];
  }
  if (method === 'POST' && url.pathname === '/user-permissions') {
    const { user } = body as { user: { key: string } };
    return [200, transactionPermissions(user.key)];
  }
  if (method === 'POST' && url.pathname === '/v2/auth/elements_login_as') {
    const { tenant_id: tenant } = body as { tenant_id: string };
    return [200, { redirect_url: `${browserUrl}/v2/auth/login_elements?token=${tenant}` }];
  }
  const facts = FACTS.exec(url.pathname);
  if (facts !== null) return factsReply(method, facts[1] ?? '', url.searchParams, body);
  return [404, { error: `The mock does not answer ${method} ${url.pathname}` }];
}

function postToApp(message: object): string {
  return `<script>parent.postMessage(${JSON.stringify(message)}, '*')</script>`;
}

/**
 * The pages the browser opens in iframes: Permit's login and logout, and the element, which lists
 * the users of the tenant in the session cookie. The login token and the cookie are its bare key.
 */
function iframePage(url: URL, cookies = ''): { html: string; cookie?: string } | undefined {
  switch (url.pathname) {
    case '/v2/auth/login_elements':
      return {
        html: postToApp({ success: true }),
        cookie: `permit_session=${url.searchParams.get('token')}; Path=/; HttpOnly; SameSite=Lax`,
      };
    case '/v2/auth/logout':
      return {
        html: postToApp({ message_type: 'logged_out' }),
        cookie: 'permit_session=; Path=/; Max-Age=0',
      };
    case '/account-members-management': {
      const tenant = /permit_session=([^;]+)/.exec(cookies)?.[1] ?? '';
      const members = [...users.values()].filter(({ roles }) => roles[tenant] !== undefined);
      return { html: members.map(({ key }) => `<p>${key}</p>`).join('') };
    }
    default:
      return undefined;
  }
}

function send(response: ServerResponse, [status, body]: Reply): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

/** The PDP's port in docker-compose.yml. The app image sets PORT for Next.js, so it is fixed. */
const port = 7000;
createServer((request, response) => {
  if (request.url === '/healthy') {
    send(response, [200, { status: 'ok' }]);
    return;
  }
  const iframe = iframePage(new URL(request.url ?? '/', browserUrl), request.headers.cookie);
  if (iframe !== undefined) {
    if (iframe.cookie !== undefined) response.setHeader('set-cookie', iframe.cookie);
    response.writeHead(200, { 'content-type': 'text/html' }).end(iframe.html);
    return;
  }
  reply(request).then(
    (answer) => {
      // The decisions go to the log too, to read next to the app's log when a test fails.
      const decisions = request.url?.startsWith('/allowed') ? ` ${JSON.stringify(answer[1])}` : '';
      console.info(`${request.method} ${request.url} -> ${answer[0]}${decisions}`);
      send(response, answer);
    },
    (error: unknown) => {
      console.error(`${request.method} ${request.url} failed: ${String(error)}`);
      send(response, [500, { error: String(error) }]);
    },
  );
}).listen(port, () => console.info(`Permit mock listening on port ${port}`));
