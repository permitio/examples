import { Permit } from 'permitio';
import { loadPermitConfig } from '#src/config';

const config = loadPermitConfig();

/**
 * The app's one Permit client. Checks go to the PDP at PERMIT_PDP_URL (the local PDP container).
 * Writes of users, tenants, role assignments and ticket instances go through the PDP too
 * (`proxyFactsViaPdp`), which passes them on to Permit's API and answers once it has the change
 * itself, for up to `factsSyncTimeout` seconds. So a customer reads the ticket it just created on
 * the next request, instead of after the PDP's next sync.
 */
const permit = new Permit({
  token: config.apiKey,
  apiUrl: config.apiUrl,
  pdp: config.pdpUrl,
  proxyFactsViaPdp: true,
  factsSyncTimeout: 10,
});

export default permit;
