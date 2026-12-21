// The OAuth 2.0 authorization code flow with PKCE against Cognito's endpoints. PKCE (Proof Key for
// Code Exchange) lets a browser app exchange the code for tokens without a client secret.

/**
 * @typedef {object} CognitoClient
 * @property {string} domain The user pool's domain, such as
 *   https://x.auth.us-east-1.amazoncognito.com
 * @property {string} clientId The app client's ID
 * @property {string} redirectUri Where Cognito sends the browser back: one of the client's callback
 *   URLs
 */

/**
 * The tokens Cognito's token endpoint returns.
 *
 * @typedef {object} Tokens
 * @property {string} access_token
 * @property {string} id_token
 * @property {number} expires_in Seconds the access and ID tokens stay valid
 */

/**
 * @param {Uint8Array} bytes
 * @returns {string} The bytes as base64url, without padding.
 */
export function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** @returns {string} 32 random bytes as base64url: a PKCE code verifier or an OAuth state. */
export function randomString() {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * @param {string} verifier
 * @returns {Promise<string>} The S256 code challenge: the verifier's SHA-256 hash, base64url.
 */
export async function codeChallenge(verifier) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(hash));
}

/**
 * @param {CognitoClient} client
 * @param {{ state: string; challenge: string }} request
 * @returns {string} The URL of Cognito's login page for this sign-in.
 */
export function authorizeUrl(client, { state, challenge }) {
  const url = new URL('/oauth2/authorize', client.domain);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    scope: 'openid email',
    state,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  }).toString();
  return url.toString();
}

/**
 * @param {CognitoClient} client
 * @param {{ code: string; verifier: string }} grant
 * @returns {{ url: string; body: URLSearchParams }} The token request that exchanges the code.
 */
export function tokenRequest(client, { code, verifier }) {
  return {
    url: new URL('/oauth2/token', client.domain).toString(),
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: client.clientId,
      code,
      code_verifier: verifier,
      redirect_uri: client.redirectUri,
    }),
  };
}

/**
 * @param {CognitoClient} client
 * @returns {string} Cognito's logout URL, which ends the Cognito session and comes back here.
 */
export function logoutUrl(client) {
  const url = new URL('/logout', client.domain);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    logout_uri: client.redirectUri,
  }).toString();
  return url.toString();
}

/**
 * @param {unknown} value A token endpoint response.
 * @returns {value is Tokens} Whether it holds the tokens the app needs.
 */
export function isTokens(value) {
  if (typeof value !== 'object' || value === null) return false;
  const tokens = /** @type {Record<string, unknown>} */ (value);
  return (
    typeof tokens['access_token'] === 'string' &&
    typeof tokens['id_token'] === 'string' &&
    typeof tokens['expires_in'] === 'number'
  );
}
