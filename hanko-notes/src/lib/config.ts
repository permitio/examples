/** Thrown when a setting the app needs is missing; the message says how to fix it. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** The SQLite file that holds the notes (`:memory:` in tests). */
export function databasePath(): string {
  return process.env['DATABASE_PATH'] ?? '.data/notes.db';
}

/**
 * The Hanko API URL the browser talks to (Hanko Cloud: Settings > General > API URL). Undefined
 * when it is not set, which the app shows as a configuration error.
 */
export function hankoApiUrl(): string | undefined {
  const url = process.env['HANKO_API_URL'];
  return url === undefined || url === '' ? undefined : url;
}

/**
 * The Hanko API URL the server fetches signing keys from. The same as `HANKO_API_URL` unless
 * `HANKO_SERVER_API_URL` is set, as it is when Compose runs Hanko next to the app.
 */
export function hankoServerApiUrl(): string {
  const serverUrl = process.env['HANKO_SERVER_API_URL'];
  if (serverUrl !== undefined && serverUrl !== '') return serverUrl;
  const url = hankoApiUrl();
  if (url === undefined) {
    throw new ConfigError(
      'HANKO_API_URL is not set. Copy .env.example to .env and add your Hanko API URL.',
    );
  }
  return url;
}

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
