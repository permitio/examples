/**
 * A test-only OpenID Connect provider, for the browser test's OIDC sign-in. It runs the
 * authorization code flow with PKCE for one public client, as Auth0 or Keycloak do, with one user
 * who signs in by clicking a link:
 *
 * - `GET /.well-known/openid-configuration` and `GET /jwks`: discovery and the signing key.
 * - `GET /authorize`: the sign-in page, then `GET /approve`, which sends the browser back with a
 *   code.
 * - `POST /token`: the code (and its PKCE verifier) for an ID token.
 * - `GET /logout`: RP-initiated logout, back to the app's home page.
 *
 * Its key is made at start and never leaves the process, so only this provider's tokens verify.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  APP_URL,
  OIDC_STUB_CLIENT_ID,
  OIDC_STUB_ISSUER,
  OIDC_STUB_PORT,
  OIDC_STUB_USER,
} from '@e2e/stub-settings';
import { CALLBACK_PATH } from '@/lib/oidc';

const appOrigin = new URL(APP_URL).origin;
const redirectUri = `${appOrigin}${CALLBACK_PATH}`;
const { privateKey, publicKey } = await generateKeyPair('RS256');
const publicJwk = {
  ...(await exportJWK(publicKey)),
  kid: 'e2e-oidc-key',
  alg: 'RS256',
  use: 'sig',
};

/** Sign-ins waiting for the user to click, by request id, then codes waiting for /token. */
const pending = new Map<string, { state: string; nonce: string; challenge: string }>();
const codes = new Map<string, { nonce: string; challenge: string }>();

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function send(response: ServerResponse, status: number, body: string, type: string) {
  response.writeHead(status, { 'Content-Type': type, 'Access-Control-Allow-Origin': appOrigin });
  response.end(body);
}

const sendJson = (response: ServerResponse, status: number, body: unknown) =>
  send(response, status, JSON.stringify(body), 'application/json');

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
}

function authorize(response: ServerResponse, query: URLSearchParams) {
  const problems = [
    query.get('response_type') !== 'code' && 'response_type must be code',
    query.get('client_id') !== OIDC_STUB_CLIENT_ID && 'unknown client_id',
    query.get('redirect_uri') !== redirectUri && `redirect_uri must be ${redirectUri}`,
    !query.get('scope')?.split(' ').includes('openid') && 'scope must include openid',
    query.get('code_challenge_method') !== 'S256' && 'code_challenge_method must be S256',
    !query.get('code_challenge') && 'code_challenge is missing',
    !query.get('state') && 'state is missing',
    !query.get('nonce') && 'nonce is missing',
  ].filter((problem) => problem !== false);
  if (problems.length > 0) return send(response, 400, problems.join('\n'), 'text/plain');
  const request = randomUUID();
  pending.set(request, {
    state: query.get('state') ?? '',
    nonce: query.get('nonce') ?? '',
    challenge: query.get('code_challenge') ?? '',
  });
  const name = `${OIDC_STUB_USER.given_name} ${OIDC_STUB_USER.family_name}`;
  const body =
    '<h1>Fake OIDC provider (tests only)</h1>' +
    `<a href="/approve?request=${request}">Sign in as ${escapeHtml(name)}</a>`;
  return send(response, 200, page('Fake OIDC provider', body), 'text/html');
}

function approve(response: ServerResponse, query: URLSearchParams) {
  const request = pending.get(query.get('request') ?? '');
  if (request === undefined) return send(response, 400, 'Unknown sign-in request', 'text/plain');
  pending.delete(query.get('request') ?? '');
  const code = randomUUID();
  codes.set(code, { nonce: request.nonce, challenge: request.challenge });
  const back = new URL(redirectUri);
  back.search = new URLSearchParams({ code, state: request.state }).toString();
  response.writeHead(302, { Location: back.toString() });
  return response.end();
}

async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

async function token(request: IncomingMessage, response: ServerResponse) {
  const form = await readForm(request);
  const grant = codes.get(form.get('code') ?? '');
  codes.delete(form.get('code') ?? '');
  const challenge = createHash('sha256')
    .update(form.get('code_verifier') ?? '')
    .digest('base64url');
  if (
    grant === undefined ||
    form.get('grant_type') !== 'authorization_code' ||
    form.get('client_id') !== OIDC_STUB_CLIENT_ID ||
    form.get('redirect_uri') !== redirectUri ||
    challenge !== grant.challenge
  ) {
    return sendJson(response, 400, { error: 'invalid_grant' });
  }
  const idToken = await new SignJWT({ ...OIDC_STUB_USER, email_verified: true, nonce: grant.nonce })
    .setProtectedHeader({ alg: 'RS256', kid: publicJwk.kid })
    .setIssuer(OIDC_STUB_ISSUER)
    .setAudience(OIDC_STUB_CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  return sendJson(response, 200, {
    access_token: randomUUID(),
    token_type: 'Bearer',
    expires_in: 300,
    id_token: idToken,
  });
}

function logout(response: ServerResponse, query: URLSearchParams) {
  const home = `${appOrigin}/`;
  if (
    query.get('client_id') !== OIDC_STUB_CLIENT_ID ||
    query.get('post_logout_redirect_uri') !== home ||
    !query.get('id_token_hint')
  ) {
    return send(response, 400, 'Unknown client_id, logout URI or ID token', 'text/plain');
  }
  response.writeHead(302, { Location: home });
  return response.end();
}

async function route(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? '/', OIDC_STUB_ISSUER);
  const { pathname, searchParams } = url;
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': appOrigin,
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'content-type',
    });
    return response.end();
  }
  if (request.method === 'GET' && pathname === '/.well-known/openid-configuration') {
    return sendJson(response, 200, {
      issuer: OIDC_STUB_ISSUER,
      authorization_endpoint: `${OIDC_STUB_ISSUER}/authorize`,
      token_endpoint: `${OIDC_STUB_ISSUER}/token`,
      jwks_uri: `${OIDC_STUB_ISSUER}/jwks`,
      end_session_endpoint: `${OIDC_STUB_ISSUER}/logout`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      code_challenge_methods_supported: ['S256'],
    });
  }
  if (request.method === 'GET' && pathname === '/jwks') {
    return sendJson(response, 200, { keys: [publicJwk] });
  }
  if (request.method === 'GET' && pathname === '/authorize')
    return authorize(response, searchParams);
  if (request.method === 'GET' && pathname === '/approve') return approve(response, searchParams);
  if (request.method === 'POST' && pathname === '/token') return token(request, response);
  if (request.method === 'GET' && pathname === '/logout') return logout(response, searchParams);
  return sendJson(response, 404, { error: `The OIDC stub does not serve ${pathname}` });
}

createServer((request, response) => {
  route(request, response).catch((error: unknown) => {
    console.error('[oidc-stub] %s %s:', request.method, request.url, error);
    if (!response.headersSent) sendJson(response, 500, { error: String(error) });
  });
}).listen(OIDC_STUB_PORT, '127.0.0.1', () => {
  console.info(`[oidc-stub] Listening on ${OIDC_STUB_ISSUER}`);
});
