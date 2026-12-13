/**
 * A stand-in for an Auth0 tenant, for the browser test only, so it needs no Auth0 account. It
 * answers what the app's two Auth0 clients call: the browser's `@auth0/auth0-react` (`/authorize`
 * with PKCE, including the silent `prompt=none` sign-in, `/oauth/token` and `/v2/logout`), and the
 * server (`/.well-known/jwks.json` and `/userinfo`). Its login page signs in one of the people in
 * e2e/fixture.ts at the click of a button, with no password. Never run it anywhere but localhost.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { SignJWT, exportJWK, generateKeyPair, jwtVerify } from 'jose';
import { APP_URL, AUDIENCE, CLIENT_ID, IDP_URL, PEOPLE, PORTS } from '#e2e/fixture';

const ISSUER = `${IDP_URL}/`;
const APP_ORIGIN = new URL(APP_URL).origin;
const SESSION_COOKIE = 'mock_auth0_session';

const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
const JWKS = { keys: [{ ...(await exportJWK(publicKey)), kid: 'e2e', alg: 'RS256', use: 'sig' }] };

interface PendingCode {
  person: string;
  nonce: string;
  challenge: string;
  redirectUri: string;
}
const codes = new Map<string, PendingCode>();
/** Session ID → person: the mock's own sign-in cookie, so `prompt=none` can sign in again. */
const sessions = new Map<string, string>();
/**
 * Server-made IDs for the request data the mock's pages need, so no request value is ever written
 * into HTML: an `/authorize` call's parameters for its login links, and a `prompt=none` answer.
 */
const logins = new Map<string, Exclude<ReturnType<typeof authorizeParams>, string>>();
const answers = new Map<string, unknown>();

const newId = () => randomBytes(16).toString('hex');

function send(res: ServerResponse, status: number, body: unknown, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function html(res: ServerResponse, body: string, headers = {}) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
  res.end(`<!doctype html><html><body>${body}</body></html>`);
}

async function form(req: IncomingMessage): Promise<URLSearchParams> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  if ((req.headers['content-type'] ?? '').includes('application/json'))
    return new URLSearchParams(JSON.parse(text) as Record<string, string>);
  return new URLSearchParams(text);
}

function sessionOf(req: IncomingMessage): string | undefined {
  const cookie = (req.headers.cookie ?? '')
    .split(/;\s*/)
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return cookie === undefined ? undefined : sessions.get(cookie.split('=')[1] ?? '');
}

/** The `/authorize` parameters the mock needs, or an error message. */
function authorizeParams(query: URLSearchParams) {
  const redirectUri = query.get('redirect_uri') ?? '';
  if (query.get('client_id') !== CLIENT_ID) return 'Unknown client_id';
  if (URL.parse(redirectUri)?.origin !== APP_ORIGIN) return 'redirect_uri is not the app';
  if (query.get('code_challenge_method') !== 'S256') return 'PKCE with S256 is required';
  return {
    redirectUri,
    state: query.get('state') ?? '',
    nonce: query.get('nonce') ?? '',
    challenge: query.get('code_challenge') ?? '',
  };
}

function issueCode(person: string, params: Exclude<ReturnType<typeof authorizeParams>, string>) {
  const code = randomBytes(16).toString('hex');
  codes.set(code, {
    person,
    nonce: params.nonce,
    challenge: params.challenge,
    redirectUri: params.redirectUri,
  });
  return code;
}

/** The page `prompt=none` loads in a hidden iframe: it posts the answer to the app's window. */
function webMessage(res: ServerResponse, response: Record<string, string>) {
  const id = newId();
  answers.set(id, { type: 'authorization_response', response });
  html(
    res,
    `<script>fetch('/web-message/${id}').then((r) => r.json())` +
      `.then((m) => parent.postMessage(m, ${JSON.stringify(APP_ORIGIN)}));</script>`,
  );
}

async function tokens(params: URLSearchParams) {
  const pending = codes.get(params.get('code') ?? '');
  codes.delete(params.get('code') ?? '');
  const verifier = params.get('code_verifier') ?? '';
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  if (
    params.get('grant_type') !== 'authorization_code' ||
    pending === undefined ||
    params.get('client_id') !== CLIENT_ID ||
    params.get('redirect_uri') !== pending.redirectUri ||
    challenge !== pending.challenge
  )
    return undefined;
  const person = PEOPLE[pending.person];
  if (person === undefined) return undefined;
  const sign = (claims: Record<string, unknown>, audience: string | string[]) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e' })
      .setIssuer(ISSUER)
      .setSubject(person.sub)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey);
  return {
    access_token: await sign({ scope: 'openid profile email', azp: CLIENT_ID }, [
      AUDIENCE,
      `${IDP_URL}/userinfo`,
    ]),
    id_token: await sign(
      {
        nonce: pending.nonce,
        email: person.email,
        email_verified: true,
        name: `${person.given_name} ${person.family_name}`,
        given_name: person.given_name,
        family_name: person.family_name,
      },
      CLIENT_ID,
    ),
    token_type: 'Bearer',
    expires_in: 3600,
    scope: 'openid profile email',
  };
}

const CORS = {
  'Access-Control-Allow-Origin': APP_ORIGIN,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Auth0-Client',
};

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', IDP_URL);
  const call = `${req.method} ${url.pathname}`;

  if (call === 'GET /healthy') return send(res, 200, { status: 'ok' });
  if (call === 'GET /.well-known/jwks.json') return send(res, 200, JWKS);

  if (call === 'GET /authorize') {
    const params = authorizeParams(url.searchParams);
    if (typeof params === 'string') return send(res, 400, { error: params });
    if (url.searchParams.get('prompt') === 'none') {
      const person = sessionOf(req);
      return person === undefined
        ? webMessage(res, { error: 'login_required', state: params.state })
        : webMessage(res, { code: issueCode(person, params), state: params.state });
    }
    const login = newId();
    logins.set(login, params);
    const buttons = Object.entries(PEOPLE)
      .map(
        ([name, person]) =>
          `<p><a class="person" href="/login?login=${login}&person=${name}">` +
          `Sign in as ${person.email}</a></p>`,
      )
      .join('');
    return html(res, `<h1>Mock Auth0</h1>${buttons}`);
  }

  const answer = /^GET \/web-message\/([0-9a-f]{32})$/.exec(call)?.[1];
  if (answer !== undefined && answers.has(answer)) {
    const message = answers.get(answer);
    answers.delete(answer);
    return send(res, 200, message);
  }

  if (call === 'GET /login') {
    const params = logins.get(url.searchParams.get('login') ?? '');
    const person = url.searchParams.get('person') ?? '';
    if (params === undefined || PEOPLE[person] === undefined)
      return send(res, 400, { error: 'Bad sign-in' });
    logins.delete(url.searchParams.get('login') ?? '');
    const session = randomBytes(16).toString('hex');
    sessions.set(session, person);
    const back = new URL(params.redirectUri);
    back.searchParams.set('code', issueCode(person, params));
    back.searchParams.set('state', params.state);
    res.writeHead(302, {
      Location: back.toString(),
      'Set-Cookie': `${SESSION_COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax`,
    });
    return res.end();
  }

  if (call === 'OPTIONS /oauth/token') {
    res.writeHead(204, CORS);
    return res.end();
  }
  if (call === 'POST /oauth/token') {
    const answer = await tokens(await form(req));
    return answer === undefined
      ? send(res, 403, { error: 'invalid_grant' }, CORS)
      : send(res, 200, answer, CORS);
  }

  if (call === 'GET /userinfo') {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const { payload } = await jwtVerify(token, publicKey, { issuer: ISSUER, audience: AUDIENCE });
    const person = Object.values(PEOPLE).find((p) => p.sub === payload.sub);
    if (person === undefined) return send(res, 401, { error: 'Unknown user' });
    return send(res, 200, { ...person, email_verified: true });
  }

  // The app's returnTo is always its own origin, so the mock sends every logout there.
  if (call === 'GET /v2/logout') {
    res.writeHead(302, {
      Location: APP_URL,
      'Set-Cookie': `${SESSION_COOKIE}=; Path=/; Max-Age=0`,
    });
    return res.end();
  }

  return send(res, 404, { error: `The mock has no ${call}` });
}

createServer((req, res) => {
  route(req, res).catch((err: unknown) => {
    console.error('mock-auth0:', err);
    send(res, 401, { error: String(err) });
  });
}).listen(PORTS.idp, '127.0.0.1', () => {
  console.log(`mock-auth0 listening on ${IDP_URL}`);
});
