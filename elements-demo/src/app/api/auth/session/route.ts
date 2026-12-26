import { NextResponse } from 'next/server';
import { SESSION_COOKIE, userOfJwt } from '@/lib/app-session';
import { describeError, json } from '@/lib/http';
import { bearerToken } from '@/lib/oidc-server';

/**
 * Starts the app's own session for the cookie login: keeps the signed-in user's JWT in a cookie. In
 * your app, your sign-in sets the session cookie. The cookie is `Secure` when the app is on HTTPS;
 * the demo runs on plain HTTP.
 */
export async function POST(request: Request): Promise<Response> {
  const jwt = bearerToken(request);
  if (jwt === undefined) return json({ error: "Send the user's JWT as a bearer token" }, 401);
  try {
    await userOfJwt(jwt);
  } catch (error) {
    console.error(`[api/auth/session] The JWT was refused: ${describeError(error)}`);
    return json({ error: 'The JWT was refused' }, 401);
  }
  const response = new NextResponse(null, { status: 204 });
  response.cookies.set(SESSION_COOKIE, jwt, {
    httpOnly: true,
    secure: new URL(request.url).protocol === 'https:',
    sameSite: 'lax',
    path: '/',
  });
  return response;
}

/** Ends the app's session, as your sign-out would. */
export function DELETE(): Response {
  const response = new NextResponse(null, { status: 204 });
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
