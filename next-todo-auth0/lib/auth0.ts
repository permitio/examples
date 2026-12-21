import { Auth0Client } from '@auth0/nextjs-auth0/server';
import type { SessionData } from '@auth0/nextjs-auth0/types';
import { ROLES_CLAIM } from '@/lib/config';

/**
 * Keeps the roles claim in the session. Without this hook the SDK stores only the standard ID token
 * claims (`sub`, `name`, `email`, ...) and drops custom ones such as the roles claim.
 */
export async function keepRolesClaim(session: SessionData): Promise<SessionData> {
  const { sub, name, nickname, picture, email } = session.user;
  const roles = session.user[ROLES_CLAIM];
  return {
    ...session,
    user: {
      sub,
      ...(name === undefined ? {} : { name }),
      ...(nickname === undefined ? {} : { nickname }),
      ...(picture === undefined ? {} : { picture }),
      ...(email === undefined ? {} : { email }),
      ...(Array.isArray(roles) ? { [ROLES_CLAIM]: roles } : {}),
    },
  };
}

let client: Auth0Client | undefined;

/**
 * The Auth0 client. It reads AUTH0_DOMAIN, AUTH0_CLIENT_ID, AUTH0_CLIENT_SECRET, AUTH0_SECRET and
 * APP_BASE_URL from the environment. After login Auth0 sends the user to /postLogin, which syncs
 * the user and their roles to Permit.
 */
export function getAuth0(): Auth0Client {
  client ??= new Auth0Client({
    signInReturnToPath: '/postLogin',
    beforeSessionSaved: keepRolesClaim,
    // useUser() asks /auth/profile on every page; 204 instead of 401 keeps the signed-out page
    // free of a failed-request error in the browser console.
    noContentProfileResponseWhenUnauthenticated: true,
  });
  return client;
}
