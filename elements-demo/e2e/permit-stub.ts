/**
 * A test-only stand-in for Permit, for the browser test (`pnpm test:e2e`). It answers the few calls
 * the app and the Elements SDK make, so the test runs with no Permit account and no network:
 *
 * - `GET /v2/api-key/scope`: the API key's environment, the `envId` of the Elements login.
 * - `POST /allowed/bulk`: the PDP's bulk check, decided from the user's roles in the tenant.
 * - `POST /v2/auth/elements_login_as`: a login for a user the app's server names, with its API key.
 * - `POST /v2/auth/<envId>/elements_fe_login_as`: the frontendOnly login. It verifies the user's JWT
 *   with the app's signing key or the keys of `e2e/oidc-stub.ts`, as Permit does with the
 *   environment's JWKS.
 * - `GET /v2/auth/login_elements`: the login URL both logins answer. It takes the login's one-time
 *   token, sets the session cookie, and tells the Elements SDK the login worked.
 * - `GET /v2/auth/logout?notify=1`: ends the session, deletes its cookie, and tells the Elements SDK
 *   so.
 * - `POST /v2/auth/<envId>/user_invites/<code>/approve`: gives the invited user their role, or says
 *   why not.
 * - `PUT /v2/facts/…/users/<key>`, and `GET` and `POST /v2/facts/…/role_assignments`: the user sync
 *   after an OIDC sign-in. The `POST` also takes the reviewer of an approval, who must be an
 *   admin.
 * - `GET /e2e/users/<key>`: a synced user and their roles, for the test to check.
 * - `POST /e2e/invites`: invites an email address to the default tenant, for the test.
 * - `GET /e2e/session`: whose session the browser has, or whose the element's token names, for the
 *   elements of `e2e/embed-stub.ts`.
 *
 * Both logins refuse a user with no role in the tenant the way Permit does: with HTTP 200, no
 * token, and the URL of the error page as the login URL.
 *
 * It also creates the app's signing key, the one step of setup the app needs. Setup itself never
 * runs in the test, so nothing is written to a Permit environment.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRemoteJWKSet, importJWK, jwtVerify, type JWTPayload } from 'jose';
import { z } from 'zod';
import {
  APP_URL,
  EMBED_ERROR_PATH,
  OIDC_STUB_CLIENT_ID,
  OIDC_STUB_ISSUER,
  SIGNING_KEY_PATH,
  STUB_API_KEY,
  STUB_EMBED_URL,
  STUB_ENV_ID,
  STUB_INVITES_URL,
  STUB_PORT,
  STUB_SESSION_URL,
  STUB_URL,
} from '@e2e/stub-settings';
import { ensureSigningKey, publicJwks } from '@/lib/jwt';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';
import {
  DEFAULT_TENANT,
  isTenant,
  PERSONAS,
  ROLE_PERMISSIONS,
  ROLES,
  type DocumentAction,
  type Role,
} from '@/lib/personas';

const bulkCheckSchema = z.array(
  z.object({
    user: z.object({ key: z.string() }),
    action: z.string(),
    resource: z.object({ type: z.string(), tenant: z.string().optional() }),
  }),
);
const loginAsSchema = z.object({ tenant_id: z.string(), user_id: z.string() });
const frontendLoginSchema = z.object({ tenant_id: z.string(), user_jwt: z.string() });
const userSchema = z.object({
  key: z.string(),
  email: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});
const roleSchema = z.object({ user: z.string(), role: z.enum(ROLES), tenant: z.string() });
const reviewerSchema = z.object({
  user: z.string(),
  role: z.literal('_Reviewer_'),
  resource_instance: z.string().startsWith('document:delete-'),
  tenant: z.string(),
});
const inviteSchema = z.object({ email: z.email() });

/** The users the app synced after an OIDC sign-in. */
const syncedUsers = new Map<string, z.infer<typeof userSchema>>();

/** Everyone's roles, by tenant and user. Setup gives the demo users theirs, but not the invited. */
const roles = new Map<string, Set<Role>>();
const rolesOf = (user: string, tenant: string) => [...(roles.get(`${tenant} ${user}`) ?? [])];
function assign(user: string, tenant: string, role: Role) {
  roles.set(`${tenant} ${user}`, new Set([...rolesOf(user, tenant), role]));
}
for (const { key, roles: rolesByTenant } of PERSONAS.filter(({ isInvited }) => !isInvited)) {
  for (const [tenant, role] of Object.entries(rolesByTenant)) assign(key, tenant, role);
}

/** The invitations to the default tenant as a viewer, by their code. */
const invites = new Map<string, { email: string; status: 'pending' | 'approved' }>();

/** The Elements logins by session id, and the one-time tokens that start their cookie sessions. */
const sessions = new Map<string, { user: string; tenant: string }>();
const oneTimeTokens = new Map<string, string>();
const SESSION_COOKIE = 'permit_session';
const ELEMENT_TOKEN_PREFIX = 'permit_elements_permit_session_';
const COOKIE_ATTRIBUTES = 'Path=/; HttpOnly; SameSite=Lax';

const oidcKeys = createRemoteJWKSet(new URL(`${OIDC_STUB_ISSUER}/jwks`));

const signingKey = await ensureSigningKey(SIGNING_KEY_PATH);
const [publicJwk] = publicJwks(signingKey).keys;
if (publicJwk === undefined) throw new Error('The signing key has no public half');
const verificationKey = await importJWK(publicJwk, 'RS256');

const appOrigin = new URL(APP_URL).origin;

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

function allowOrigin(response: ServerResponse, origin: string) {
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Access-Control-Allow-Credentials', 'true');
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

function hasApiKey(request: IncomingMessage): boolean {
  return request.headers.authorization === `Bearer ${STUB_API_KEY}`;
}

function mayDo(user: string, tenant: string | undefined, action: string): boolean {
  return rolesOf(user, tenant ?? '').some((role) =>
    ROLE_PERMISSIONS[role].includes(action as DocumentAction),
  );
}

/** The claims of a JWT the app signed or of an ID token from the OIDC stub, else undefined. */
async function verifiedClaims(userJwt: string): Promise<JWTPayload | undefined> {
  const demo = await jwtVerify(userJwt, verificationKey, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  }).catch(() => undefined);
  const verified =
    demo ??
    (await jwtVerify(userJwt, oidcKeys, {
      issuer: OIDC_STUB_ISSUER,
      audience: OIDC_STUB_CLIENT_ID,
    }).catch(() => undefined));
  return verified?.payload;
}

/** The user sync's calls to the Permit API, under `/v2/facts/<project>/<env>`. */
async function facts(request: IncomingMessage, response: ServerResponse, url: URL) {
  if (!hasApiKey(request)) return sendJson(response, 401, { detail: 'Bad API key' });
  const path = url.pathname.split('/').slice(5).map(decodeURIComponent);
  const [collection, key, rest] = path;
  if (request.method === 'PUT' && collection === 'users' && key !== undefined && !rest) {
    const user = userSchema.parse(await readBody(request));
    if (user.key !== key) return sendJson(response, 422, { detail: 'The key does not match' });
    syncedUsers.set(key, user);
    return sendJson(response, 200, { ...user, id: key, organization_id: 'e2e-org' });
  }
  if (request.method === 'GET' && collection === 'role_assignments') {
    const user = url.searchParams.get('user') ?? '';
    const tenant = url.searchParams.get('tenant') ?? '';
    const assigned = rolesOf(user, tenant).map((role) => ({ user, role, tenant, id: role }));
    return sendJson(response, 200, assigned);
  }
  if (request.method === 'POST' && collection === 'role_assignments' && key === undefined) {
    const body = await readBody(request);
    const reviewer = reviewerSchema.safeParse(body).data;
    if (reviewer !== undefined) {
      const isAdmin = rolesOf(reviewer.user, reviewer.tenant).includes('admin');
      if (!isAdmin) return sendJson(response, 422, { detail: 'Not an admin of the tenant' });
      return sendJson(response, 200, { ...reviewer, id: randomUUID() });
    }
    const { user, role, tenant } = roleSchema.parse(body);
    if (!syncedUsers.has(user) || !isTenant(tenant)) {
      return sendJson(response, 404, { detail: 'No such user or tenant' });
    }
    assign(user, tenant, role);
    return sendJson(response, 200, { user, role, tenant, id: role });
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
    allow: resource.type === 'document' && mayDo(user.key, resource.tenant, action),
  }));
  return sendJson(response, 200, { allow });
}

/** The answer to a refused login. The reason is in the URL as text, which the browser encodes. */
function refusal(error: string, detail: string) {
  const redirectUrl = `${STUB_EMBED_URL}${EMBED_ERROR_PATH}?error=${error}. ${detail}`;
  return { token: null, redirect_url: redirectUrl, error, error_code: 404 };
}

/** The answer to a login: a new session, whose cookie the login URL sets, or a refusal. */
function loginAnswer(user: string, tenant: string) {
  if (!isTenant(tenant)) return refusal('Tenant not found', `tenant_id=${tenant}`);
  if (rolesOf(user, tenant).length === 0) return refusal('User not found', `user_id=${user}`);
  const session = randomUUID();
  const token = randomUUID();
  sessions.set(session, { user, tenant });
  oneTimeTokens.set(token, session);
  return {
    token,
    redirect_url: `${STUB_URL}/v2/auth/login_elements?token=${token}`,
    element_bearer_token: `${ELEMENT_TOKEN_PREFIX}${session}`,
    error: null,
  };
}

/** The login of a user the app's server names. */
async function loginAs(request: IncomingMessage, response: ServerResponse) {
  if (!hasApiKey(request)) return sendJson(response, 401, { detail: 'Bad API key' });
  const { tenant_id: tenant, user_id: user } = loginAsSchema.parse(await readBody(request));
  return sendJson(response, 200, loginAnswer(user, tenant));
}

/** The frontendOnly login, of the user a verified JWT names. */
async function frontendLogin(request: IncomingMessage, response: ServerResponse) {
  allowOrigin(response, appOrigin);
  const { tenant_id: tenant, user_jwt: userJwt } = frontendLoginSchema.parse(
    await readBody(request),
  );
  const user = (await verifiedClaims(userJwt))?.sub;
  if (user === undefined) {
    return sendJson(response, 400, { message: 'The JWT token could not be decoded' });
  }
  return sendJson(response, 200, loginAnswer(user, tenant));
}

/** The login iframe: it sets the session cookie, and tells the Elements SDK the login worked. */
function loginElements(response: ServerResponse, token: string) {
  const session = oneTimeTokens.get(token);
  oneTimeTokens.delete(token);
  if (session === undefined || !sessions.has(session)) {
    return sendJson(response, 401, { detail: 'Invalid authorization token.' });
  }
  response.setHeader('Set-Cookie', `${SESSION_COOKIE}=${session}; ${COOKIE_ATTRIBUTES}`);
  const message = JSON.stringify({ success: true, me: { actor: { env_id: STUB_ENV_ID } } });
  const script = `parent.postMessage(${message}, ${JSON.stringify(appOrigin)});`;
  return send(response, 200, html('Logged in', `<script>${script}</script>`), 'text/html');
}

/** The session of the element's token when the request has one, else of the session cookie. */
function sessionOf(request: IncomingMessage): string | undefined {
  const { authorization, cookie } = request.headers;
  if (authorization !== undefined) return authorization.split(ELEMENT_TOKEN_PREFIX)[1];
  const cookies = (cookie ?? '').split('; ');
  return cookies.find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`))?.split('=')[1];
}

/** The logout iframe: it ends the session of the cookie, and tells the Elements SDK so. */
function logout(request: IncomingMessage, response: ServerResponse) {
  sessions.delete(sessionOf(request) ?? '');
  response.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Max-Age=0; ${COOKIE_ATTRIBUTES}`);
  const script = `parent.postMessage({ message_type: 'logged_out' }, '*');`;
  return send(response, 200, html('Logged out', `<script>${script}</script>`), 'text/html');
}

/** The answers to an approval. */
async function approve(request: IncomingMessage, response: ServerResponse, code: string) {
  allowOrigin(response, appOrigin);
  const body = inviteSchema.safeParse(await readBody(request));
  if (!body.success) {
    const detail = [{ loc: ['body', 'email'], msg: 'value is not a valid email address' }];
    return sendJson(response, 422, { detail });
  }
  const claims = await verifiedClaims(request.headers.authorization?.split(' ')[1] ?? '');
  if (claims?.sub === undefined) return sendJson(response, 401, { detail: 'Invalid token.' });
  const invite = invites.get(code);
  // Permit's 404 has a `message` and no `detail`.
  if (invite === undefined) return sendJson(response, 404, { message: `No invite ${code}` });
  if (claims['email_verified'] !== true || claims['email'] !== invite.email) {
    return sendJson(response, 403, { detail: 'This token cannot approve this invite' });
  }
  if (invite.status === 'approved') {
    return sendJson(response, 400, { detail: `User invite ${code} is already approved` });
  }
  invite.status = 'approved';
  assign(claims.sub, DEFAULT_TENANT, 'viewer');
  return sendJson(response, 200, { id: randomUUID(), key: claims.sub, email: invite.email });
}

/** The browser asks before it sends JSON or a token to another origin. */
function allowRequest(response: ServerResponse, origin: string) {
  allowOrigin(response, origin);
  response.writeHead(204, {
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'authorization, content-type',
  });
  return response.end();
}

async function route(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? '/', STUB_URL);
  const { pathname } = url;
  const frontendLoginPath = `/v2/auth/${STUB_ENV_ID}/elements_fe_login_as`;
  const [, inviteCode] =
    pathname.match(`^/v2/auth/${STUB_ENV_ID}/user_invites/([^/]+)/approve$`) ?? [];

  if (request.method === 'OPTIONS') {
    return allowRequest(response, url.href === STUB_SESSION_URL ? STUB_EMBED_URL : appOrigin);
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
  if (request.method === 'POST' && pathname === '/v2/auth/elements_login_as') {
    return loginAs(request, response);
  }
  if (request.method === 'POST' && pathname === frontendLoginPath) {
    return frontendLogin(request, response);
  }
  if (request.method === 'GET' && pathname === '/v2/auth/login_elements') {
    return loginElements(response, url.searchParams.get('token') ?? '');
  }
  if (request.method === 'GET' && `${pathname}${url.search}` === '/v2/auth/logout?notify=1') {
    return logout(request, response);
  }
  if (request.method === 'POST' && inviteCode !== undefined) {
    return approve(request, response, inviteCode);
  }
  if (request.method === 'POST' && url.href === STUB_INVITES_URL) {
    const code = randomUUID();
    invites.set(code, { ...inviteSchema.parse(await readBody(request)), status: 'pending' });
    return sendJson(response, 200, { code });
  }
  if (request.method === 'GET' && url.href === STUB_SESSION_URL) {
    allowOrigin(response, STUB_EMBED_URL);
    const session = sessions.get(sessionOf(request) ?? '');
    return sendJson(response, session === undefined ? 401 : 200, session ?? {});
  }
  if (pathname.startsWith('/v2/facts/')) return facts(request, response, url);
  if (request.method === 'GET' && pathname.startsWith('/e2e/users/')) {
    const user = syncedUsers.get(decodeURIComponent(pathname.slice('/e2e/users/'.length)));
    if (user === undefined) return sendJson(response, 404, { detail: 'Not synced' });
    return sendJson(response, 200, { ...user, roles: rolesOf(user.key, DEFAULT_TENANT) });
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
