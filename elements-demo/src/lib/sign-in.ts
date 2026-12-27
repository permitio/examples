import { z } from 'zod';

/** The demo's own sign-in, in place of yours. Nothing here is about Permit Elements. */

const tokenAnswer = z.object({ token: z.string() });
const errorAnswer = z.object({ error: z.string() });

async function post(path: string, init: RequestInit, failure: string): Promise<Response> {
  const response = await fetch(path, { method: 'POST', ...init });
  if (response.ok) return response;
  const body: unknown = await response.json().catch(() => undefined);
  const reason = errorAnswer.safeParse(body).data?.error ?? `HTTP ${response.status}`;
  throw new Error(`${failure}: ${reason}`);
}

/** A demo user's JWT, from the app's stand-in for an identity provider. */
export async function demoUserJwt(user: string): Promise<string> {
  const headers = { 'Content-Type': 'application/json' };
  const init = { headers, body: JSON.stringify({ user }) };
  const response = await post('/api/auth/jwt', init, `Could not get a JWT for ${user}`);
  return tokenAnswer.parse(await response.json()).token;
}

/** Starts the app's own session, whose cookie the cookie login needs. */
export async function startAppSession(jwt: string): Promise<void> {
  const init = { headers: { Authorization: `Bearer ${jwt}` } };
  await post('/api/auth/session', init, "Could not start the app's session");
}
