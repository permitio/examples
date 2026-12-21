// The demo page: sign in with Cognito, sync the user to Permit, then ask the app to say or wave
// hello. The app asks Permit; this page only shows the answers.
import {
  authorizeUrl,
  codeChallenge,
  isTokens,
  logoutUrl,
  randomString,
  tokenRequest,
} from './pkce.js';

/** @typedef {import('./pkce.js').CognitoClient} CognitoClient */
/** @typedef {{ accessToken: string; idToken: string; expiresAt: number }} Session */
/** @typedef {{ key: string; email?: string; created: boolean; roles: string[] }} SyncedUser */

const SESSION_KEY = 'session';
const USER_KEY = 'user';
const ACTIONS = /** @type {const} */ (['say', 'wave']);

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function element(id, type) {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`The page has no #${id}`);
  return found;
}

const view = {
  status: element('status', HTMLParagraphElement),
  signedOut: element('signed-out', HTMLElement),
  signedIn: element('signed-in', HTMLElement),
  email: element('email', HTMLElement),
  userKey: element('user-key', HTMLElement),
  roles: element('roles', HTMLElement),
  allowed: element('allowed', HTMLUListElement),
  log: element('log', HTMLOListElement),
  signIn: element('sign-in', HTMLButtonElement),
  signOut: element('sign-out', HTMLButtonElement),
  refresh: element('refresh', HTMLButtonElement),
  say: element('say', HTMLButtonElement),
  wave: element('wave', HTMLButtonElement),
};

/** @param {string} message @param {'info' | 'error'} [kind] */
function showStatus(message, kind = 'info') {
  view.status.textContent = message;
  view.status.dataset['kind'] = kind;
}

/** @returns {Session | undefined} The stored session, unless its tokens have expired. */
function loadSession() {
  const raw = sessionStorage.getItem(SESSION_KEY);
  if (raw === null) return undefined;
  const session = /** @type {Session} */ (JSON.parse(raw));
  if (Date.now() >= session.expiresAt) {
    sessionStorage.removeItem(SESSION_KEY);
    return undefined;
  }
  return session;
}

/** @param {Response} response @returns {Promise<string>} The error the API sent, or the status. */
async function errorOf(response) {
  try {
    const body = /** @type {{ error?: unknown }} */ (await response.json());
    if (typeof body.error === 'string') return body.error;
  } catch {
    // Not JSON: the status line says enough.
  }
  return `HTTP ${response.status} ${response.statusText}`;
}

/**
 * Calls the app's API with a token. A 401 means the session is over, so the page signs out.
 *
 * @param {string} path
 * @param {string} token
 * @param {'GET' | 'POST'} method
 */
async function api(path, token, method) {
  const response = await fetch(path, { method, headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 401) {
    sessionStorage.clear();
    showSignedOut(`Signed out: ${await errorOf(response)}`);
  }
  return response;
}

/** @param {CognitoClient} client */
async function signIn(client) {
  const state = randomString();
  const verifier = randomString();
  sessionStorage.setItem(`pkce-${state}`, verifier);
  window.location.assign(authorizeUrl(client, { state, challenge: await codeChallenge(verifier) }));
}

/**
 * Cognito sent the browser back with `?code=…&state=…`: exchange the code for tokens, then sync the
 * user to Permit.
 *
 * @param {CognitoClient} client
 * @param {URLSearchParams} params
 */
async function finishSignIn(client, params) {
  window.history.replaceState({}, document.title, '/');
  const state = params.get('state') ?? '';
  const verifier = sessionStorage.getItem(`pkce-${state}`);
  sessionStorage.removeItem(`pkce-${state}`);
  const code = params.get('code');
  if (verifier === null || code === null)
    throw new Error('Unexpected sign-in response: sign in again');

  const request = tokenRequest(client, { code, verifier });
  const response = await fetch(request.url, { method: 'POST', body: request.body });
  if (!response.ok) throw new Error(`Cognito did not issue tokens: ${await errorOf(response)}`);
  const tokens = /** @type {unknown} */ (await response.json());
  if (!isTokens(tokens)) throw new Error('Cognito answered without an access and ID token');
  /** @type {Session} */
  const session = {
    accessToken: tokens.access_token,
    idToken: tokens.id_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));

  const sync = await api('/api/sync', session.idToken, 'POST');
  if (!sync.ok) throw new Error(`Could not sync the user to Permit: ${await errorOf(sync)}`);
  const user = /** @type {SyncedUser} */ (await sync.json());
  sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  console.info('User synced');
}

/** @param {string} [message] */
function showSignedOut(message) {
  view.signedIn.hidden = true;
  view.signedOut.hidden = false;
  if (message !== undefined) showStatus(message, 'error');
}

/** @param {Session} session */
async function showPermissions(session) {
  view.allowed.replaceChildren();
  const response = await api('/api/permissions', session.accessToken, 'GET');
  if (response.status === 401) return;
  if (!response.ok) {
    showStatus(await errorOf(response), 'error');
    return;
  }
  const { allowed } = /** @type {{ allowed: Record<string, boolean> }} */ (await response.json());
  for (const action of ACTIONS) {
    const item = document.createElement('li');
    item.dataset['allowed'] = String(allowed[action] === true);
    item.textContent = `${action}: ${allowed[action] ? 'allowed' : 'denied'}`;
    view.allowed.append(item);
  }
}

/** @param {Session} session @param {'say' | 'wave'} action */
async function sendHello(session, action) {
  const response = await api(`/api/hello/${action}`, session.accessToken, 'POST');
  if (response.status === 401) return;
  const body = /** @type {{ message?: string; error?: string }} */ (await response.json());
  const item = document.createElement('li');
  item.dataset['allowed'] = String(response.ok);
  item.textContent = `POST /api/hello/${action}: ${response.status} ${body.message ?? body.error ?? ''}`;
  view.log.prepend(item);
}

/** @param {Session} session */
async function showSignedIn(session) {
  const raw = sessionStorage.getItem(USER_KEY);
  const user = raw === null ? undefined : /** @type {SyncedUser} */ (JSON.parse(raw));
  view.email.textContent = user?.email ?? 'unknown';
  view.userKey.textContent = user?.key ?? 'unknown';
  view.roles.textContent = user?.roles.join(', ') ?? 'unknown';
  view.signedOut.hidden = true;
  view.signedIn.hidden = false;
  await showPermissions(session);
}

async function main() {
  const configResponse = await fetch('/api/config');
  if (!configResponse.ok) throw new Error(`No app config: ${await errorOf(configResponse)}`);
  const config = /** @type {{ cognitoDomain: string; clientId: string }} */ (
    await configResponse.json()
  );
  /** @type {CognitoClient} */
  const client = {
    domain: config.cognitoDomain,
    clientId: config.clientId,
    redirectUri: window.location.origin,
  };

  view.signIn.addEventListener('click', () => {
    signIn(client).catch((err) => showStatus(String(err), 'error'));
  });
  view.signOut.addEventListener('click', () => {
    sessionStorage.clear();
    window.location.assign(logoutUrl(client));
  });

  const params = new URLSearchParams(window.location.search);
  const error = params.get('error');
  if (error !== null) {
    window.history.replaceState({}, document.title, '/');
    showSignedOut(`Cognito: ${params.get('error_description') ?? error}`);
    return;
  }
  if (params.has('code')) await finishSignIn(client, params);

  const session = loadSession();
  if (session === undefined) {
    showSignedOut();
    return;
  }
  view.refresh.addEventListener('click', () => {
    showPermissions(session).catch((err) => showStatus(String(err), 'error'));
  });
  for (const action of ACTIONS) {
    view[action].addEventListener('click', () => {
      sendHello(session, action).catch((err) => showStatus(String(err), 'error'));
    });
  }
  await showSignedIn(session);
}

main().catch((err) => {
  showSignedOut();
  showStatus(err instanceof Error ? err.message : String(err), 'error');
});
