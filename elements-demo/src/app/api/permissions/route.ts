import { oidcSettings } from '@/lib/env';
import { badRequest, describeError, json } from '@/lib/http';
import { bearerToken, verifyIdToken } from '@/lib/oidc-server';
import { documentPermissions } from '@/lib/permit';
import { findPersona, isTenant } from '@/lib/personas';

/**
 * The user to check: the subject of the ID token a user who signed in with the OIDC provider sends
 * as a bearer token, or else the demo user the `user` query parameter names.
 */
async function userToCheck(request: Request): Promise<{ user: string } | { error: Response }> {
  const token = bearerToken(request);
  if (token === undefined) {
    const user = new URL(request.url).searchParams.get('user') ?? '';
    if (findPersona(user) === undefined) return { error: badRequest(`${user} is not a demo user`) };
    return { user };
  }
  const settings = oidcSettings();
  if (settings === null) return { error: json({ error: 'OIDC sign-in is not configured' }, 404) };
  try {
    return { user: (await verifyIdToken(token, settings)).sub };
  } catch (error) {
    console.error(`[api/permissions] The ID token was refused: ${describeError(error)}`);
    return { error: json({ error: 'The ID token was refused' }, 401) };
  }
}

/** What a user may do to a document of a tenant, as the local PDP decides it now. */
export async function GET(request: Request): Promise<Response> {
  const tenant = new URL(request.url).searchParams.get('tenant');
  if (!isTenant(tenant)) return badRequest('Pass a demo tenant as ?tenant=<key>');
  const checked = await userToCheck(request);
  if ('error' in checked) return checked.error;
  const { user } = checked;
  try {
    return json({ user, permissions: await documentPermissions(user, tenant) });
  } catch (error) {
    console.error(`[api/permissions] The PDP did not answer: ${describeError(error)}`);
    return json({ error: 'The PDP did not answer' }, 502);
  }
}
