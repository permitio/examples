/** Thrown when a setting the app needs is missing; the message says how to fix it. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * The custom claim the Auth0 Action adds to the ID token with the user's Auth0 roles. Auth0 claim
 * names need a namespace; use your own in your app, in the Action and here.
 */
export const ROLES_CLAIM = 'my_app_name/roles';

/** The tenant the app assigns roles in. Without multi-tenancy, Permit's `default` tenant. */
export const TENANT = 'default';

export interface PermitSettings {
  token: string;
  apiUrl: string;
  pdp: string;
}

/** Where the Permit SDK sends data changes (the API) and permission checks (the PDP). */
export function permitSettings(): PermitSettings {
  const token = process.env['PERMIT_API_KEY'];
  if (token === undefined || token === '') {
    throw new ConfigError(
      "PERMIT_API_KEY is not set. Copy .env.example to .env and add your Permit environment's " +
        'API key.',
    );
  }
  return {
    token,
    apiUrl: process.env['PERMIT_API_URL'] ?? 'https://api.permit.io',
    pdp: process.env['PERMIT_PDP_URL'] ?? 'http://localhost:7766',
  };
}
