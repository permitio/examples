import { oidcSettings } from '@/lib/env';
import { describeError, json } from '@/lib/http';
import { bearerToken, verifyIdToken, type IdTokenClaims } from '@/lib/oidc-server';
import { syncOidcUser } from '@/lib/oidc-user';

/**
 * Syncs the user who signed in with the OIDC provider to Permit, before the browser logs them in to
 * the Elements: Permit logs in only a user it knows, with a role in the tenant. The browser sends
 * the ID token as its bearer token; the user comes from the verified token only.
 */
export async function POST(request: Request): Promise<Response> {
  const settings = oidcSettings();
  if (settings === null) return json({ error: 'OIDC sign-in is not configured' }, 404);
  const token = bearerToken(request);
  if (token === undefined) return json({ error: 'Send the ID token as a bearer token' }, 401);

  let claims: IdTokenClaims;
  try {
    claims = await verifyIdToken(token, settings);
  } catch (error) {
    console.error(`[api/auth/oidc/sync] The ID token was refused: ${describeError(error)}`);
    return json({ error: 'The ID token was refused' }, 401);
  }
  try {
    return json(await syncOidcUser(claims));
  } catch (error) {
    console.error(`[api/auth/oidc/sync] Could not sync ${claims.sub}: ${describeError(error)}`);
    return json({ error: 'Could not sync the user to Permit' }, 502);
  }
}
