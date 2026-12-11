import type { FusionAuthConfig } from '#src/config';
import type { FusionAuthUser } from '#src/permit';

/**
 * The calls the app and setup make to FusionAuth: its OAuth endpoints for sign-in, and its user
 * search API for setup. Each goes over plain `fetch`.
 */

/** FusionAuth refused a call or could not be reached. The message says which call. */
export class FusionAuthError extends Error {
  override name = 'FusionAuthError';
}

const TIMEOUT_MS = 10_000;

async function call(label: string, url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new FusionAuthError(`${label}: FusionAuth did not answer at ${url} (${reason})`, {
      cause: err,
    });
  }
  const text = await response.text();
  if (!response.ok)
    throw new FusionAuthError(
      `${label}: FusionAuth answered ${response.status} ${text.slice(0, 300)}`,
    );
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new FusionAuthError(`${label}: FusionAuth's answer is not JSON`);
  }
}

function stringField(body: unknown, name: string, label: string): string {
  const value = (body as Record<string, unknown> | null)?.[name];
  if (typeof value !== 'string' || value === '')
    throw new FusionAuthError(`${label}: FusionAuth's answer has no ${name}`);
  return value;
}

/** The address of FusionAuth's login page, for a sign-in that uses PKCE. */
export function authorizeUrl(
  config: FusionAuthConfig,
  request: { redirectUri: string; challenge: string; state: string },
): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: request.redirectUri,
    response_type: 'code',
    scope: 'openid email',
    code_challenge: request.challenge,
    code_challenge_method: 'S256',
    state: request.state,
  });
  return `${config.url}/oauth2/authorize?${params}`;
}

/** The address of FusionAuth's logout page, which ends its own session and sends the user back. */
export function logoutUrl(config: FusionAuthConfig, postLogoutRedirectUri: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    post_logout_redirect_uri: postLogoutRedirectUri,
  });
  return `${config.url}/oauth2/logout?${params}`;
}

/**
 * Exchanges the authorization code for tokens, proving the sign-in with the PKCE verifier and the
 * client secret, then reads the user's ID and email from FusionAuth's user info endpoint.
 */
export async function signInUser(
  config: FusionAuthConfig,
  grant: { code: string; verifier: string; redirectUri: string },
): Promise<FusionAuthUser> {
  const tokens = await call('token exchange', `${config.internalUrl}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code: grant.code,
      code_verifier: grant.verifier,
      redirect_uri: grant.redirectUri,
    }),
  });
  const accessToken = stringField(tokens, 'access_token', 'token exchange');
  const info = await call('user info', `${config.internalUrl}/oauth2/userinfo`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return {
    id: stringField(info, 'sub', 'user info'),
    email: stringField(info, 'email', 'user info'),
  };
}

const PAGE_SIZE = 100;

/** Every user in FusionAuth, read a page at a time through the user search API. */
export async function listUsers(baseUrl: string, apiKey: string): Promise<FusionAuthUser[]> {
  const users: FusionAuthUser[] = [];
  for (let startRow = 0; ; startRow += PAGE_SIZE) {
    const page = (await call('user search', `${baseUrl}/api/user/search`, {
      method: 'POST',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        search: {
          queryString: '*',
          numberOfResults: PAGE_SIZE,
          startRow,
          sortFields: [{ name: 'email' }],
        },
      }),
    })) as { users?: Array<{ id?: unknown; email?: unknown }>; total?: unknown } | null;
    const found = page?.users ?? [];
    for (const user of found) {
      // A user who signs in with a username only has no email, so Permit can't give it a role.
      if (typeof user.id === 'string' && typeof user.email === 'string')
        users.push({ id: user.id, email: user.email });
    }
    const total = typeof page?.total === 'number' ? page.total : 0;
    if (found.length < PAGE_SIZE || startRow + PAGE_SIZE >= total) return users;
  }
}

export interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
}

/**
 * Waits until FusionAuth answers with the example's application, which means Kickstart has created
 * the API key and the application. FusionAuth's status endpoint answers before Kickstart finishes.
 */
export async function waitForKickstart(
  baseUrl: string,
  apiKey: string,
  applicationId: string,
  { timeoutMs, intervalMs }: WaitOptions = { timeoutMs: 180_000, intervalMs: 2_000 },
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await call('read application', `${baseUrl}/api/application/${applicationId}`, {
        headers: { Authorization: apiKey },
      });
      return;
    } catch (err) {
      if (Date.now() >= deadline) {
        const reason = err instanceof Error ? err.message : String(err);
        throw new FusionAuthError(
          `FusionAuth did not finish Kickstart within ${timeoutMs / 1000} s: ${reason}`,
          { cause: err },
        );
      }
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
