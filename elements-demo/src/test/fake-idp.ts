import { createHash, randomUUID } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';

const ALGORITHM = 'RS256';

/**
 * A fake OpenID Connect provider at the fetch boundary: discovery, JWKS, and an authorization code
 * flow with PKCE for one public client. `authorize` stands in for the user signing in at the
 * provider's page. Nothing leaves the process.
 */
export async function fakeIdp({
  issuer = 'https://idp.test/',
  clientId = 'client-1',
  endSession = true,
}: { issuer?: string; clientId?: string; endSession?: boolean } = {}) {
  const { privateKey, publicKey } = await generateKeyPair(ALGORITHM);
  const publicJwk = { ...(await exportJWK(publicKey)), kid: 'idp-key', alg: ALGORITHM, use: 'sig' };
  const base = issuer.endsWith('/') ? issuer : `${issuer}/`;
  const codes = new Map<string, { challenge: string; nonce: string; redirectUri: string }>();
  const requests: string[] = [];

  /** An ID token for the client, signed with the provider's key; `claims` override the defaults. */
  const idToken = (claims: JWTPayload = {}, key = privateKey) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      sub: 'user-1',
      email: 'dana@example.com',
      iss: issuer,
      aud: clientId,
      iat: now,
      exp: now + 300,
      ...claims,
    })
      .setProtectedHeader({ alg: ALGORITHM, kid: 'idp-key' })
      .sign(key);
  };

  const discovery = {
    issuer,
    authorization_endpoint: `${base}authorize`,
    token_endpoint: `${base}token`,
    jwks_uri: `${base}jwks`,
    ...(endSession ? { end_session_endpoint: `${base}logout` } : {}),
  };

  async function token(body: URLSearchParams): Promise<Response> {
    const grant = codes.get(body.get('code') ?? '');
    codes.delete(body.get('code') ?? '');
    const challenge = createHash('sha256')
      .update(body.get('code_verifier') ?? '')
      .digest('base64url');
    if (
      grant === undefined ||
      body.get('grant_type') !== 'authorization_code' ||
      body.get('client_id') !== clientId ||
      body.get('redirect_uri') !== grant.redirectUri ||
      challenge !== grant.challenge
    ) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    return Response.json({
      access_token: 'opaque-access-token',
      token_type: 'Bearer',
      expires_in: 300,
      id_token: await idToken({ nonce: grant.nonce }),
    });
  }

  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (url.href === `${base}.well-known/openid-configuration`) return Response.json(discovery);
    if (url.href === `${base}jwks`) return Response.json({ keys: [publicJwk] });
    if (url.href === `${base}token` && init?.method === 'POST') {
      return token(new URLSearchParams(String(init.body)));
    }
    return Response.json({ error: 'not_found' }, { status: 404 });
  };

  /** The user signs in: the callback URL the provider sends the browser back to. */
  function authorize(authorizationUrl: string): URL {
    const query = new URL(authorizationUrl).searchParams;
    const code = randomUUID();
    const redirectUri = query.get('redirect_uri') ?? '';
    codes.set(code, {
      challenge: query.get('code_challenge') ?? '',
      nonce: query.get('nonce') ?? '',
      redirectUri,
    });
    const callback = new URL(redirectUri);
    callback.search = new URLSearchParams({ code, state: query.get('state') ?? '' }).toString();
    return callback;
  }

  return {
    issuer,
    clientId,
    publicJwk,
    idToken,
    authorize,
    requests,
    fetch: fetchImpl as typeof fetch,
  };
}

/** A Storage stand-in for sessionStorage. */
export function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}
