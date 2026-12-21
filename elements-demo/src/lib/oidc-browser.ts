import { decodeJwt } from 'jose';
import * as oauth from 'oauth4webapi';
import { z } from 'zod';
import { CALLBACK_PATH, OIDC_SCOPES, type OidcClientSettings } from '@/lib/oidc';

/**
 * The sign-in with the OIDC provider, in the browser: the authorization code flow with PKCE, for a
 * public client (no client secret), as an Auth0 Single Page Application or any OIDC provider runs
 * it. The ID token it ends with is what the app logs the user in to the Elements with.
 */

const PENDING_KEY = 'elements-demo:oidc-sign-in';
const SESSION_KEY = 'elements-demo:oidc-session';

/** What the sign-in needs from the browser; tests pass their own. */
export interface BrowserContext {
  /** The page's origin: the redirect URIs are under it. */
  origin: string;
  /** Where the sign-in keeps its state across the provider's redirects (sessionStorage). */
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  fetch?: typeof fetch;
}

export function browserContext(): BrowserContext {
  return { origin: window.location.origin, storage: window.sessionStorage };
}

/** The request options oauth4webapi takes: plain HTTP only for an `http:` issuer, a local one. */
function requestOptions(settings: OidcClientSettings, context: BrowserContext) {
  const fetchImpl = context.fetch;
  return {
    // Marked deprecated only to make it stand out: the module allows it for local providers.
    [oauth.allowInsecureRequests]: new URL(settings.issuer).protocol === 'http:',
    ...(fetchImpl === undefined
      ? {}
      : {
          // oauth4webapi's options are RequestInit's, typed without `undefined` members.
          [oauth.customFetch]: (url: string, options: object) =>
            fetchImpl(url, options as RequestInit),
        }),
  };
}

async function discover(
  settings: OidcClientSettings,
  context: BrowserContext,
): Promise<oauth.AuthorizationServer> {
  const issuer = new URL(settings.issuer);
  const response = await oauth.discoveryRequest(issuer, {
    algorithm: 'oidc',
    ...requestOptions(settings, context),
  });
  return oauth.processDiscoveryResponse(issuer, response);
}

/** A path on this site to come back to, never another origin. */
export function safeReturnTo(value: unknown): string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')
    ? value
    : '/';
}

const pendingSignIn = z.object({
  verifier: z.string(),
  state: z.string(),
  nonce: z.string(),
  returnTo: z.string(),
});

/**
 * The provider's authorization URL to send the browser to. The PKCE verifier, state and nonce wait
 * in storage for {@link completeSignIn}, with the page to return to.
 */
export async function signInUrl(
  settings: OidcClientSettings,
  returnTo: string,
  context: BrowserContext,
): Promise<string> {
  const as = await discover(settings, context);
  if (as.authorization_endpoint === undefined) {
    throw new Error(`${settings.issuer} has no authorization endpoint`);
  }
  const verifier = oauth.generateRandomCodeVerifier();
  const state = oauth.generateRandomState();
  const nonce = oauth.generateRandomNonce();
  const pending = { verifier, state, nonce, returnTo: safeReturnTo(returnTo) };
  context.storage.setItem(PENDING_KEY, JSON.stringify(pending));

  const url = new URL(as.authorization_endpoint);
  url.search = new URLSearchParams({
    client_id: settings.clientId,
    redirect_uri: `${context.origin}${CALLBACK_PATH}`,
    response_type: 'code',
    scope: OIDC_SCOPES,
    code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
    state,
    nonce,
  }).toString();
  return url.toString();
}

function takePending(context: BrowserContext): z.infer<typeof pendingSignIn> {
  const stored = context.storage.getItem(PENDING_KEY);
  context.storage.removeItem(PENDING_KEY);
  let parsed: unknown;
  try {
    parsed = stored === null ? undefined : (JSON.parse(stored) as unknown);
  } catch {
    parsed = undefined;
  }
  const pending = pendingSignIn.safeParse(parsed);
  if (!pending.success) {
    throw new Error('No sign-in was started in this tab, or it was already used. Sign in again.');
  }
  return pending.data;
}

/**
 * Completes the sign-in on the callback page: checks the state, exchanges the code (with the PKCE
 * verifier) for tokens, and checks the ID token's issuer, audience, expiry and nonce. Returns the
 * ID token and the page to return to.
 */
export async function completeSignIn(
  settings: OidcClientSettings,
  callbackUrl: URL,
  context: BrowserContext,
): Promise<{ idToken: string; returnTo: string }> {
  const pending = takePending(context);
  const as = await discover(settings, context);
  const client: oauth.Client = { client_id: settings.clientId };
  const params = oauth.validateAuthResponse(as, client, callbackUrl, pending.state);
  const response = await oauth.authorizationCodeGrantRequest(
    as,
    client,
    oauth.None(),
    params,
    `${context.origin}${CALLBACK_PATH}`,
    pending.verifier,
    requestOptions(settings, context),
  );
  const result = await oauth.processAuthorizationCodeResponse(as, client, response, {
    expectedNonce: pending.nonce,
    requireIdToken: true,
  });
  if (result.id_token === undefined) throw new Error('The provider sent no ID token');
  return { idToken: result.id_token, returnTo: pending.returnTo };
}

export interface OidcSession {
  idToken: string;
  /** The user's `sub`: their Permit user key. */
  user: string;
}

const sessionClaims = z.object({ sub: z.string().min(1), exp: z.number() });

/** Keeps the signed-in user's ID token for this tab. */
export function saveSession(context: Pick<BrowserContext, 'storage'>, idToken: string): void {
  context.storage.setItem(SESSION_KEY, idToken);
}

/**
 * The signed-in user, or null when nobody is, or their ID token has expired: Permit refuses an
 * expired token, so the user signs in again (the provider's own session usually makes that a
 * redirect and back).
 */
export function readSession(
  context: Pick<BrowserContext, 'storage'>,
  now: Date = new Date(),
): OidcSession | null {
  const idToken = context.storage.getItem(SESSION_KEY);
  if (idToken === null) return null;
  let claims: z.infer<typeof sessionClaims> | undefined;
  try {
    claims = sessionClaims.safeParse(decodeJwt(idToken)).data;
  } catch {
    claims = undefined;
  }
  if (claims === undefined || claims.exp * 1000 <= now.getTime()) {
    context.storage.removeItem(SESSION_KEY);
    return null;
  }
  return { idToken, user: claims.sub };
}

/**
 * Ends the app's session, and returns the provider's logout URL that ends the provider's session
 * too, or null when the provider publishes no `end_session_endpoint` (an Auth0 tenant without
 * RP-Initiated Logout discovery). The provider sends the browser back to the home page.
 */
export async function signOutUrl(
  settings: OidcClientSettings,
  context: BrowserContext,
): Promise<string | null> {
  const idToken = context.storage.getItem(SESSION_KEY);
  context.storage.removeItem(SESSION_KEY);
  const as = await discover(settings, context);
  if (as.end_session_endpoint === undefined) return null;
  const url = new URL(as.end_session_endpoint);
  url.searchParams.set('client_id', settings.clientId);
  url.searchParams.set('post_logout_redirect_uri', `${context.origin}/`);
  if (idToken !== null) url.searchParams.set('id_token_hint', idToken);
  return url.toString();
}
