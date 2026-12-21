/** Helpers to call the route handlers the way Next.js does, signed in with a Hanko token. */
import { NextRequest } from 'next/server';
import { sessionToken } from '#test/hanko-fake';

/** The `cookie` header of a user signed in with Hanko. */
export async function signedIn(userId: string, email?: string): Promise<string> {
  const token = await sessionToken(userId, email === undefined ? {} : { email });
  return `hanko=${token}`;
}

/** A request to the app, signed in when `cookie` is given. */
export function request(
  path: string,
  init: { method?: string; cookie?: string; body?: unknown } = {},
): NextRequest {
  const headers = new Headers();
  if (init.cookie !== undefined) headers.set('cookie', init.cookie);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  return new NextRequest(new URL(path, 'http://localhost:3000'), {
    method: init.method ?? 'GET',
    headers,
    ...(init.body === undefined
      ? {}
      : { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }),
  });
}

/** The second argument Next.js passes to a route handler. */
export function params<P>(value: P): { params: Promise<P> } {
  return { params: Promise.resolve(value) };
}

/** The JSON body of a response. */
export async function body<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
