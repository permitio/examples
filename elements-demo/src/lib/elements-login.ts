import { z } from 'zod';
import { DEFAULT_PERMIT_API_URL } from '@/lib/env';

const tokenAnswer = z.object({ token: z.string() });
const errorAnswer = z.object({ error: z.string() });

/** The demo user's JWT, from the app's stand-in for an identity provider. */
export async function fetchUserJwt(user: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const response = await fetchImpl('/api/auth/jwt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user }),
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const reason = errorAnswer.safeParse(body).data?.error ?? `HTTP ${response.status}`;
    throw new Error(`Could not get a JWT for ${user}: ${reason}`);
  }
  return tokenAnswer.parse(body).token;
}

export interface FrontendOnlyLogin {
  userJwt: string;
  tenant: string;
  envId: string;
  permitApiUrl: string;
}

/** The login call as the page shows it, with this environment's values. */
export function loginSnippet({ tenant, envId, permitApiUrl }: Omit<FrontendOnlyLogin, 'userJwt'>) {
  const apiUrlLine =
    permitApiUrl === DEFAULT_PERMIT_API_URL ? '' : `\n  permitApiUrl: '${permitApiUrl}',`;
  return `import permit, { LoginMethod } from '@permitio/permit-js';

await permit.elements.login({
  loginMethod: LoginMethod.frontendOnly,
  userJwt: '<the signed-in user’s JWT>',
  tenant: '${tenant}',
  envId: '${envId}',${apiUrlLine}
});`;
}

/** The iframe as the page embeds it. */
export function iframeSnippet(src: string, title: string): string {
  return `<iframe
  src="${src}"
  title="${title}"
  width="100%"
  height="600"
  style="border: none"
></iframe>`;
}

/** An error permit-js rejected with, as text: it rejects with a string on an error answer. */
export function loginError(error: unknown): string {
  if (typeof error === 'string') return error;
  return error instanceof Error ? error.message : 'Permit Elements login failed';
}

/** The demo user whose Elements session this page holds, if any. */
let sessionUser: string | undefined;

/**
 * Logs `user` in to Permit Elements with the frontendOnly method: permit-js sends the user's JWT to
 * Permit, which verifies it with the environment's JWKS. A page that holds `user`'s session already
 * keeps it, and another user's session ends first. Logging out only when needed matters: permit-js
 * waits for its logout iframe to load, and Chromium fires no load event for the logout's 204
 * answer, so `logout()` resolves only after its 10-second fallback. permit-js is loaded only here,
 * in the browser.
 */
export async function loginToElements(user: string, login: FrontendOnlyLogin): Promise<void> {
  if (sessionUser === user) return;
  const { default: permit, LoginMethod } = await import('@permitio/permit-js');
  if (sessionUser !== undefined) {
    sessionUser = undefined;
    await permit.elements.logout();
  }
  await permit.elements.login({ loginMethod: LoginMethod.frontendOnly, ...login });
  sessionUser = user;
}

/** Ends the Elements session, as your sign-out code would. */
export async function logoutOfElements(): Promise<void> {
  sessionUser = undefined;
  const { default: permit } = await import('@permitio/permit-js');
  await permit.elements.logout();
}
