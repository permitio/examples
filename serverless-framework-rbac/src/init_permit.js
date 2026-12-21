import { Permit } from 'permitio';
import { requireEnv } from '#src/lib/config';

/**
 * The Permit client the functions share. Checks go to the PDP at PERMIT_PDP_URL. So do the writes
 * (users, resource instances, roles, relationships), which then wait up to 10 seconds for the PDP
 * to apply them: a document can be read right after the request that created it.
 */
export const permit = new Permit({
  token: requireEnv('PERMIT_SDK_TOKEN'),
  pdp: requireEnv('PERMIT_PDP_URL'),
  apiUrl: process.env['PERMIT_API_URL'] || 'https://api.permit.io',
  proxyFactsViaPdp: true,
  factsSyncTimeout: 10,
});
