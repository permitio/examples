/** Where the app and setup find Permit. */
export interface PermitConfig {
  apiKey: string;
  apiUrl: string;
  pdpUrl: string;
}

const API_KEY_HINT = 'set PERMIT_API_KEY to an environment API key from Permit (see .env.example)';

function url(env: NodeJS.ProcessEnv, name: string, fallback: string, protocols: string[]): string {
  const value = env[name]?.trim() || fallback;
  const protocol = URL.parse(value)?.protocol;
  if (protocol === undefined || !protocols.includes(protocol))
    throw new Error(`Invalid ${name}: expected a URL such as ${fallback}`);
  return value.replace(/\/+$/, '');
}

/** Permit's settings from the environment. Errors name a variable, never its value. */
export function loadPermitConfig(env: NodeJS.ProcessEnv = process.env): PermitConfig {
  const apiKey = env['PERMIT_API_KEY']?.trim();
  if (!apiKey) throw new Error(`Missing PERMIT_API_KEY: ${API_KEY_HINT}`);
  return {
    apiKey,
    apiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io', ['http:', 'https:']),
    pdpUrl: url(env, 'PERMIT_PDP_URL', 'http://localhost:7766', ['http:', 'https:']),
  };
}

/** The Postgres connection string. */
export function loadDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return url(env, 'DATABASE_URL', 'postgresql://postgres:postgres@localhost:5432/deals', [
    'postgresql:',
    'postgres:',
  ]);
}

/** The port the app listens on. */
export function loadPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env['PORT']?.trim();
  if (!raw) return 3000;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error('Invalid PORT: expected a port number from 1 to 65535');
  return value;
}

/**
 * The address the app listens on: 127.0.0.1 unless HOST says otherwise, since the demo has no
 * sign-in. The Docker image sets HOST=0.0.0.0, and Compose publishes the port on 127.0.0.1 only.
 */
export function loadHost(env: NodeJS.ProcessEnv = process.env): string {
  return env['HOST']?.trim() || '127.0.0.1';
}
