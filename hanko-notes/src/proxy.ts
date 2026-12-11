import { type NextRequest, NextResponse } from 'next/server';
import { hankoApiUrl } from '@/lib/config';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/hanko';

const LOGIN_PATH = '/auth/login';
const CONFIG_ERROR_PATH = '/config-error';

/**
 * Authenticates page requests with Hanko: without HANKO_API_URL every page shows the configuration
 * error, visitors without a valid Hanko session go to the login page, and signed-in users skip it.
 * The API routes verify the session and ask Permit themselves (src/lib/api.ts).
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (hankoApiUrl() === undefined) {
    return NextResponse.rewrite(new URL(CONFIG_ERROR_PATH, request.url));
  }
  let user;
  try {
    user = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  } catch (error) {
    console.error('Could not verify the Hanko session:', error);
    return new NextResponse('Could not reach Hanko to verify your session.', { status: 503 });
  }
  if (pathname === LOGIN_PATH) {
    return user === null ? NextResponse.next() : NextResponse.redirect(new URL('/', request.url));
  }
  if (user === null) return NextResponse.redirect(new URL(LOGIN_PATH, request.url));
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api/|_next/|favicon.ico|config-error).*)'],
};
