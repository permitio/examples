import { Permit } from 'permitio';
import { useRuntimeConfig } from '#imports';

// Nuxt's runtime config (nuxt.config.ts), filled from the NUXT_PERMIT_* environment variables
// when the server starts.
const config = useRuntimeConfig();

if (!config.permitToken) {
  throw new Error(
    'NUXT_PERMIT_TOKEN is not set. Run the app with Docker Compose, or see .env.example.',
  );
}

/**
 * The app's Permit client. Checks go to the PDP at `permitPdp`; writes (users and role assignments)
 * go to Permit's API at `permitApiUrl`.
 *
 * The SDK's own logging is off: it logs every non-2xx answer as an error, including the 409s and
 * 404s the app expects. The app logs each failed call itself (`server/utils/api.ts`).
 */
export const permit = new Permit({
  token: config.permitToken,
  pdp: config.permitPdp,
  apiUrl: config.permitApiUrl,
  log: { level: 'silent' },
});
