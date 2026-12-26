import type { Permit } from 'permitio';
import { z } from 'zod';
import { userOfJwt } from '@/lib/app-session';
import { describeError, json, readJson } from '@/lib/http';
import { getPermit } from '@/lib/permit';
import { mayOpenTenant } from '@/lib/personas';

type LoginAnswer = Awaited<ReturnType<Permit['elements']['loginAs']>>;

const body = z.object({ tenant: z.string() });

/** The tenant the Elements SDK posts to a login route, or undefined when the body names none. */
export async function tenantOf(request: Request): Promise<string | undefined> {
  return body.safeParse(await readJson(request)).data?.tenant;
}

/**
 * The signed-in user, or the route's error answer. The user comes from the verified JWT only. The
 * browser names the tenant, so the server checks that the user may open it.
 */
export async function userInTenant(
  jwt: string | undefined,
  tenant: string,
): Promise<string | Response> {
  if (jwt === undefined) return json({ error: 'Sign in first' }, 401);
  let user: string;
  try {
    user = await userOfJwt(jwt);
  } catch (error) {
    console.error(`[api] The JWT was refused: ${describeError(error)}`);
    return json({ error: 'The JWT was refused' }, 401);
  }
  if (!mayOpenTenant(user, tenant)) {
    return json({ error: 'You are not a member of this tenant' }, 403);
  }
  return user;
}

/**
 * Asks Permit to log the signed-in user in to the Elements of a tenant. Without a login from
 * Permit, the result is the route's error answer.
 *
 * Permit refuses a user it doesn't know, or who has no role in the tenant, with the URL of its
 * error page as the login URL. The Elements SDK opens that page like any login URL, and rejects
 * with the reason the page gives it.
 */
export async function elementsLogin(
  jwt: string | undefined,
  tenant: string,
): Promise<LoginAnswer | Response> {
  const user = await userInTenant(jwt, tenant);
  if (user instanceof Response) return user;
  try {
    // Permit write: an Elements login for the user in the tenant
    const login = await getPermit().elements.loginAs({ userId: user, tenantId: tenant });
    if (login.error) {
      console.error(`[api/elements/login] Permit refused the login: ${login.error}`);
    }
    return login;
  } catch (error) {
    console.error(`[api/elements/login] Permit gave no login: ${describeError(error)}`);
    return json({ error: 'Could not get an Elements login from Permit' }, 502);
  }
}
