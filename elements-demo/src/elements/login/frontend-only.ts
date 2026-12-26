import permit from '@permitio/permit-js';
import type { ElementsLogin } from '@/elements/login/types';

/** No login route: Permit verifies the user's JWT with the JWKS of the environment. */
export function logIn({ userJwt, tenant, envId, deployment }: ElementsLogin): Promise<true> {
  return permit.elements.login({
    loginMethod: 'frontendOnly',
    userJwt,
    tenant,
    envId,
    ...deployment,
  });
}
