import permit from '@permitio/permit-js';
import type { ElementsLogin } from '@/elements/login/types';

/** The login route gets the user's JWT in a header of your own. */
export function logIn({ userJwt, tenant, deployment }: ElementsLogin): Promise<true> {
  return permit.elements.login({
    loginMethod: 'header',
    loginUrl: '/api/elements/login',
    headers: { 'X-Demo-Session': userJwt },
    tenant,
    ...deployment,
  });
}
