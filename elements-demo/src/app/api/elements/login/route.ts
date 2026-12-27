import type { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/app-session';
import { elementsLogin, tenantOf } from '@/lib/elements-server';
import { badRequest, json } from '@/lib/http';
import { bearerToken } from '@/lib/oidc-server';

/**
 * The cookie login. The Elements SDK opens this route in a hidden iframe, so the browser sends the
 * app's session cookie with it, and the redirect takes the iframe on to Permit.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const tenant = request.nextUrl.searchParams.get('tenant');
  if (tenant === null) return badRequest('Pass the tenant as ?tenant=<key>');
  const login = await elementsLogin(request.cookies.get(SESSION_COOKIE)?.value, tenant);
  return login instanceof Response ? login : Response.redirect(login.redirect_url, 302);
}

/**
 * The bearer and custom header logins. The Elements SDK posts the tenant with the user's JWT in a
 * header, and opens the URL of the answer in a hidden iframe.
 */
export async function POST(request: Request): Promise<Response> {
  const tenant = await tenantOf(request);
  if (tenant === undefined) return badRequest('Send {"tenant": "<key>"}');
  const jwt = bearerToken(request) ?? request.headers.get('X-Demo-Session') ?? undefined;
  const login = await elementsLogin(jwt, tenant);
  return login instanceof Response ? login : json({ url: login.redirect_url });
}
