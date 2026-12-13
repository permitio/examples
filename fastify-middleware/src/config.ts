/** Settings from the environment. Errors name a variable, never its value. */

/** Where the app's authorization middleware sends its checks. */
export interface PermitConfig {
  apiKey: string;
  pdpUrl: string;
}

/** Where the setup script writes the policy, and the PDP it waits for. */
export interface SetupConfig extends PermitConfig {
  apiUrl: string;
}

const API_KEY_HINT = 'set PERMIT_API_KEY to an environment API key from Permit (see .env.example)';

function url(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const value = env[name]?.trim() || fallback;
  const protocol = URL.parse(value)?.protocol;
  if (protocol !== 'http:' && protocol !== 'https:')
    throw new Error(`Invalid ${name}: expected an http(s) URL such as ${fallback}`);
  return value.replace(/\/+$/, '');
}

export function loadPermitConfig(env: NodeJS.ProcessEnv = process.env): PermitConfig {
  const apiKey = env['PERMIT_API_KEY']?.trim();
  if (!apiKey) throw new Error(`Missing PERMIT_API_KEY: ${API_KEY_HINT}`);
  return { apiKey, pdpUrl: url(env, 'PERMIT_PDP_URL', 'http://localhost:7766') };
}

export function loadSetupConfig(env: NodeJS.ProcessEnv = process.env): SetupConfig {
  return {
    ...loadPermitConfig(env),
    apiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
  };
}

export function loadPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env['PORT']?.trim();
  if (!raw) return 3000;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error('Invalid PORT: expected a port number from 1 to 65535');
  return value;
}

/** The address the app listens on: `localhost` by default, `0.0.0.0` in its container. */
export function loadHost(env: NodeJS.ProcessEnv = process.env): string {
  return env['HOST']?.trim() || 'localhost';
}
