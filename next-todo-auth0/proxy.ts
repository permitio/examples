import type { NextRequest } from 'next/server';
import { getAuth0 } from '@/lib/auth0';

/**
 * Mounts Auth0's routes (/auth/login, /auth/callback, /auth/logout, /auth/profile) and keeps the
 * session cookie rolling. Pages and API routes check the session themselves.
 */
export function proxy(request: NextRequest) {
  return getAuth0().middleware(request);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
