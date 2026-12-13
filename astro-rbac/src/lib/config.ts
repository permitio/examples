/** Thrown when a setting the app needs is missing; the message says how to fix it. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** The resource type every check names, as created in Permit (keys are case-sensitive). */
export const RESOURCE = 'Blog';

/** The tenant the user's role is assigned in. */
export const TENANT = 'blog-tenant';

export interface PermitSettings {
  token: string;
  apiUrl: string;
  pdp: string;
}

/**
 * Where the Permit SDK sends data changes (the API) and permission checks (the PDP). Without
 * PERMIT_PDP_URL, checks go to Permit's cloud PDP, which answers RBAC checks like this example's.
 */
export function permitSettings(env: NodeJS.ProcessEnv = process.env): PermitSettings {
  const token = env['PERMIT_API_KEY'];
  if (token === undefined || token === '') {
    throw new ConfigError(
      "PERMIT_API_KEY is not set. Copy .env.example to .env and add your Permit environment's " +
        'API key.',
    );
  }
  return {
    token,
    apiUrl: nonEmpty(env['PERMIT_API_URL']) ?? 'https://api.permit.io',
    pdp: nonEmpty(env['PERMIT_PDP_URL']) ?? 'https://cloudpdp.api.permit.io',
  };
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}
