import { Permit } from 'permitio';

export interface PermitSettings {
  /** The Permit environment's API key. */
  token: string;
  /** Permit's REST API, where setup writes the policy and the app lists the demo users. */
  apiUrl: string;
  /** The SDK's own log level; `silent` by default, since setup expects 409 answers. */
  logLevel: string;
}

/** Reads the Permit settings from the environment; fails with the fix when the key is missing. */
export function permitSettings(
  env: Readonly<Record<string, string | undefined>> = process.env,
): PermitSettings {
  const token = env['PERMIT_API_KEY'];
  if (token === undefined || token === '') {
    throw new Error(
      'PERMIT_API_KEY is not set. Copy .env.example to .env and set it to the API key of the ' +
        'Permit environment this example should use.',
    );
  }
  return {
    token,
    apiUrl: env['PERMIT_API_URL'] || 'https://api.permit.io',
    logLevel: env['PERMIT_LOG_LEVEL'] || 'silent',
  };
}

let client: Permit | undefined;

/**
 * The Permit SDK client, created on first use. The app makes no `permit.check()` calls: Trino asks
 * the PDP. The app and setup use the SDK only for Permit's REST API.
 */
export function permit(): Permit {
  if (client === undefined) {
    const { token, apiUrl, logLevel } = permitSettings();
    client = new Permit({ token, apiUrl, log: { level: logLevel } });
  }
  return client;
}
