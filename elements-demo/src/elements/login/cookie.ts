import permit from '@permitio/permit-js';
import type { ElementsLogin } from '@/elements/login/types';

/** The login route reads the session cookie of your app, so the page passes no credential. */
export function logIn({ tenant, deployment }: ElementsLogin): Promise<true> {
  return permit.elements.login({
    loginMethod: 'cookie',
    loginUrl: '/api/elements/login',
    tenant,
    ...deployment,
  });
}
