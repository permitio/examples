import permit from '@permitio/permit-js';
import type { ElementsLogin } from '@/elements/login/types';

/** The login route gets the user's JWT in `Authorization: Bearer`. */
export function logIn({ userJwt, tenant, deployment }: ElementsLogin): Promise<true> {
  return permit.elements.login({
    loginMethod: 'bearer',
    loginUrl: '/api/elements/login',
    token: userJwt,
    tenant,
    ...deployment,
  });
}
