import permit from '@permitio/permit-js';
import type { ElementsLogin } from '@/elements/login/types';

/** For browsers that refuse Permit's cookie. `mount()` hands the login's token to the element. */
export function logIn({ userJwt, tenant, deployment }: ElementsLogin): Promise<true> {
  return permit.elements.login({
    loginMethod: 'supportsPrivateBrowser',
    loginUrl: '/api/elements/login/private',
    token: userJwt,
    tenant,
    ...deployment,
  });
}
