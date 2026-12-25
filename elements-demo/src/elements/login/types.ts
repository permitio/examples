import type { DeploymentOptions } from '@permitio/permit-js';

/** What a login may need. Each login method uses a part of it. */
export interface ElementsLogin {
  /** The signed-in user's JWT, from your identity provider. */
  userJwt: string;
  tenant: string;
  envId: string;
  /** `{}` for Permit's cloud. For another deployment, both of its addresses. */
  deployment: DeploymentOptions;
}
