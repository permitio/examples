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

/**
 * Logs the user in to Permit Elements with the frontendOnly method: permit-js sends the user's JWT
 * to Permit, which verifies it with the environment's JWKS. Any earlier session (another demo
 * user's) ends first. permit-js is loaded only here, in the browser.
 */
export async function loginToElements(login: FrontendOnlyLogin): Promise<void> {
  const { default: permit, LoginMethod } = await import('@permitio/permit-js');
  await permit.elements.logout();
  await permit.elements.login({ loginMethod: LoginMethod.frontendOnly, ...login });
}

/** Ends the Elements session, as your sign-out code would. */
export async function logoutOfElements(): Promise<void> {
  const { default: permit } = await import('@permitio/permit-js');
  await permit.elements.logout();
}
