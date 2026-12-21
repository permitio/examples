/**
 * A test-only stand-in for Permit, for the browser test (`pnpm test:e2e`). It answers the few calls
 * the app and permit-js make, so the test runs with no Permit account and no network:
 *
 * - `GET /v2/api-key/scope`: the API key's environment, the `envId` of the Elements login.
 * - `POST /allowed/bulk`: the PDP's bulk check, decided from `e2e/fixtures/pdp-decisions.json`.
 * - `POST /v2/auth/<envId>/elements_fe_login_as`: the frontendOnly login. It verifies the user's JWT
 *   with the app's signing key or the keys of `e2e/oidc-stub.ts`, as Permit does with the
 *   environment's JWKS, and logs in a user who signed in with OIDC only once the app synced them.
 * - `PUT /v2/facts/…/users/<key>`, and `GET` and `POST /v2/facts/…/role_assignments`: the user sync
 *   after an OIDC sign-in. The bulk check decides for a synced user from the roles given here.
 * - `GET /e2e/users/<key>`: a synced user and their roles, for the test to check.
 * - `GET /embed/<element>`: a placeholder for each element's iframe.
 *
 * It also creates the app's signing key, the one step of setup the app needs. Setup itself never
 * runs in the test, so nothing is written to a Permit environment.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { createRemoteJWKSet, importJWK, jwtVerify, type JWTPayload } from 'jose';
import { z } from 'zod';
import {
  APP_URL,
  OIDC_STUB_CLIENT_ID,
  OIDC_STUB_ISSUER,
  SIGNING_KEY_PATH,
  STUB_API_KEY,
  STUB_ENV_ID,
  STUB_PORT,
  STUB_URL,
} from '@e2e/stub-settings';
import { ELEMENTS } from '@/lib/elements';
import { ensureSigningKey, publicJwks } from '@/lib/jwt';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';
import {
  findPersona,
  ROLE_PERMISSIONS,
  TENANT,
  type DocumentAction,
  type Role,
} from '@/lib/personas';

const decisionsSchema = z.record(
  z.string(),
  z.record(z.string(), z.record(z.string(), z.boolean())),
);
const decisions = decisionsSchema.parse(
  JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/pdp-decisions.json'), 'utf8')),
);

const bulkCheckSchema = z.array(
  z.object({
    user: z.object({ key: z.string() }),
    action: z.string(),
    resource: z.object({ type: z.string(), tenant: z.string().optional() }),
  }),
);
const loginSchema = z.object({ tenant_id: z.string(), user_jwt: z.string() });
const userSchema = z.object({
  key: z.string(),
  email: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});
const roleSchema = z.object({
  user: z.string(),
  role: z.enum(['admin', 'editor', 'viewer']),
  tenant: z.string(),
});

/** The users the app synced after an OIDC sign-in, with their roles in the demo tenant. */
const syncedUsers = new Map<string, z.infer<typeof userSchema> & { roles: Role[] }>();
const oidcKeys = createRemoteJWKSet(new URL(`${OIDC_STUB_ISSUER}/jwks`));

const signingKey = await ensureSigningKey(SIGNING_KEY_PATH);
const [publicJwk] = publicJwks(signingKey).keys;
if (publicJwk === undefined) throw new Error('The signing key has no public half');
const verificationKey = await importJWK(publicJwk, 'RS256');

const appOrigin = new URL(APP_URL).origin;
const elementKeys: readonly string[] = Object.values(ELEMENTS);

function send(
  response: ServerResponse,
  status: number,
  body: string,
  contentType = 'application/json',
) {
  response.writeHead(status, { 'Content-Type': contentType });
  response.end(body);
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  send(response, status, JSON.stringify(body));
}

function html(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

function hasApiKey(request: IncomingMessage): boolean {
  return request.headers.authorization === `Bearer ${STUB_API_KEY}`;
}

function decide(user: string, action: string, type: string, tenant: string | undefined): boolean {
  if (tenant !== TENANT.key) return false;
  const synced = syncedUsers.get(user);
  if (synced === undefined) return decisions[user]?.[type]?.[action] === true;
  return (
    type === 'document' &&
    synced.roles.some((role) => ROLE_PERMISSIONS[role].includes(action as DocumentAction))
  );
}

/** The verified claims of a demo user's JWT or of an ID token from the OIDC stub, else undefined. */
async function verifyUserJwt(userJwt: string): Promise<JWTPayload | undefined> {
  const demo = await jwtVerify(userJwt, verificationKey, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  }).catch(() => undefined);
  if (demo !== undefined) return findPersona(demo.payload.sub ?? '') ? demo.payload : undefined;
  const oidc = await jwtVerify(userJwt, oidcKeys, {
    issuer: OIDC_STUB_ISSUER,
    audience: OIDC_STUB_CLIENT_ID,
  }).catch(() => undefined);
  const user = oidc === undefined ? undefined : syncedUsers.get(oidc.payload.sub ?? '');
  return user !== undefined && user.roles.length > 0 ? oidc?.payload : undefined;
}

/** The user sync's calls to the Permit API, under `/v2/facts/<project>/<env>`. */
async function facts(request: IncomingMessage, response: ServerResponse, url: URL) {
  if (!hasApiKey(request)) return sendJson(response, 401, { detail: 'Bad API key' });
  const path = url.pathname.split('/').slice(5).map(decodeURIComponent);
  const [collection, key, rest] = path;
  if (request.method === 'PUT' && collection === 'users' && key !== undefined && !rest) {
    const user = userSchema.parse(await readBody(request));
    if (user.key !== key) return sendJson(response, 422, { detail: 'The key does not match' });
    syncedUsers.set(key, { ...user, roles: syncedUsers.get(key)?.roles ?? [] });
    return sendJson(response, 200, { ...user, id: key, organization_id: 'e2e-org' });
  }
  if (request.method === 'GET' && collection === 'role_assignments') {
    const user = syncedUsers.get(url.searchParams.get('user') ?? '');
    const tenant = url.searchParams.get('tenant');
    const roles = user === undefined || tenant !== TENANT.key ? [] : user.roles;
    return sendJson(
      response,
      200,
      roles.map((role) => ({ user: user?.key, role, tenant, id: `${user?.key}-${role}` })),
    );
  }
  if (request.method === 'POST' && collection === 'role_assignments' && key === undefined) {
    const assignment = roleSchema.parse(await readBody(request));
    const user = syncedUsers.get(assignment.user);
    if (user === undefined || assignment.tenant !== TENANT.key) {
      return sendJson(response, 404, { detail: 'No such user or tenant' });
    }
    if (!user.roles.includes(assignment.role)) user.roles.push(assignment.role);
    return sendJson(response, 200, { ...assignment, id: `${user.key}-${assignment.role}` });
  }
  return unserved(response, request.method, url.pathname);
}

/** A 404 for a call the stub does not answer, logged so a failing test names the call. */
function unserved(response: ServerResponse, method: string | undefined, path: string) {
  console.warn(`[permit-stub] Not served: ${method} ${path}`);
  return sendJson(response, 404, { detail: `The stub does not serve ${method} ${path}` });
}

/** The PDP's bulk check: one `{allow}` per input, in order. */
async function bulkCheck(request: IncomingMessage, response: ServerResponse) {
  if (!hasApiKey(request)) return sendJson(response, 401, { detail: 'Bad API key' });
  const checks = bulkCheckSchema.parse(await readBody(request));
  const allow = checks.map(({ user, action, resource }) => ({
    allow: decide(user.key, action, resource.type, resource.tenant),
  }));
  return sendJson(response, 200, { allow });
}

/** The frontendOnly login: a valid JWT of a demo user gets the URL of the login iframe. */
async function login(request: IncomingMessage, response: ServerResponse) {
  response.setHeader('Access-Control-Allow-Origin', appOrigin);
  response.setHeader('Access-Control-Allow-Credentials', 'true');
  const { tenant_id: tenant, user_jwt: userJwt } = loginSchema.parse(await readBody(request));
  const payload = await verifyUserJwt(userJwt);
  if (payload === undefined || tenant !== TENANT.key) {
    return sendJson(response, 401, { detail: 'The user JWT was refused' });
  }
  return sendJson(response, 200, { redirect_url: `${STUB_URL}/e2e/logged-in` });
}

/** The login iframe: it tells permit-js the login worked, as Permit's own page does. */
function loggedIn(response: ServerResponse) {
  const message = JSON.stringify({ success: true, me: { actor: { env_id: STUB_ENV_ID } } });
  const script = `parent.postMessage(${message}, ${JSON.stringify(appOrigin)});`;
  send(response, 200, html('Logged in', `<script>${script}</script>`), 'text/html');
}

/** An element's iframe: names the element and the query the app built, for the test to check. */
function element(response: ServerResponse, url: URL, key: string) {
  const query = [...url.searchParams]
    .map(([name, value]) => `<li>${escapeHtml(name)}: ${escapeHtml(value)}</li>`)
    .join('');
  const body = `<h1>Permit element stub: ${escapeHtml(key)}</h1><ul>${query}</ul>`;
  send(response, 200, html(key, body), 'text/html');
}

async function route(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? '/', STUB_URL);
  const { pathname } = url;
  const loginPath = `/v2/auth/${STUB_ENV_ID}/elements_fe_login_as`;

  if (request.method === 'OPTIONS' && pathname === loginPath) {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': appOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'content-type',
    });
    return response.end();
  }
  if (request.method === 'GET' && pathname === '/v2/api-key/scope') {
    if (!hasApiKey(request)) return sendJson(response, 401, { detail: 'Bad API key' });
    return sendJson(response, 200, {
      organization_id: 'e2e-org',
      project_id: 'e2e-project',
      environment_id: STUB_ENV_ID,
    });
  }
  if (request.method === 'POST' && pathname === '/allowed/bulk') {
    return bulkCheck(request, response);
  }
  if (request.method === 'POST' && pathname === loginPath) return login(request, response);
  if (request.method === 'GET' && pathname === '/e2e/logged-in') return loggedIn(response);
  if (pathname.startsWith('/v2/facts/')) return facts(request, response, url);
  if (request.method === 'GET' && pathname.startsWith('/e2e/users/')) {
    const user = syncedUsers.get(decodeURIComponent(pathname.slice('/e2e/users/'.length)));
    return user === undefined
      ? sendJson(response, 404, { detail: 'Not synced' })
      : sendJson(response, 200, user);
  }
  // permit-js waits for the logout iframe's load event, which an empty 204 never fires.
  if (request.method === 'GET' && pathname === '/v2/auth/logout') {
    return send(response, 200, html('Logged out', ''), 'text/html');
  }
  const elementKey = pathname.startsWith('/embed/') ? pathname.slice('/embed/'.length) : '';
  if (request.method === 'GET' && elementKeys.includes(elementKey)) {
    return element(response, url, elementKey);
  }
  return unserved(response, request.method, pathname);
}

createServer((request, response) => {
  route(request, response).catch((error: unknown) => {
    console.error('[permit-stub] %s %s:', request.method, request.url, error);
    if (!response.headersSent) sendJson(response, 500, { detail: String(error) });
  });
}).listen(STUB_PORT, '127.0.0.1', () => {
  console.info(`[permit-stub] Listening on ${STUB_URL}`);
});
