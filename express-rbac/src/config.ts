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
const MIN_SECRET_LENGTH = 32;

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

/** The key that signs and verifies the access tokens (HS256). */
export function loadAccessTokenSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env['ACCESS_TOKEN_SECRET']?.trim() ?? '';
  if (secret.length < MIN_SECRET_LENGTH)
    throw new Error(
      `Missing or short ACCESS_TOKEN_SECRET: set it to at least ${MIN_SECRET_LENGTH} random ` +
        'characters, such as the output of `openssl rand -hex 32` (see .env.example)',
    );
  return secret;
}

export function loadPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env['PORT']?.trim();
  if (!raw) return 3000;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error('Invalid PORT: expected a port number from 1 to 65535');
  return value;
}
