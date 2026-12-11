/** The scripts' settings, from their environment. Errors name a variable, never its value. */
export interface Config {
  apiKey: string;
  apiUrl: string;
  /** The PDP's decision API: the export waits until it answers as the policy says. */
  pdpUrl: string;
  /** The OPA inside the PDP, which the export reads the policy and data from. */
  opaUrl: string;
}

const API_KEY_HINT = 'set PERMIT_API_KEY to an environment API key from Permit (see .env.example)';

function url(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const value = env[name]?.trim() || fallback;
  const protocol = URL.parse(value)?.protocol;
  if (protocol !== 'http:' && protocol !== 'https:')
    throw new Error(`Invalid ${name}: expected an http(s) URL such as ${fallback}`);
  return value.replace(/\/+$/, '');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = env['PERMIT_API_KEY']?.trim();
  if (!apiKey) throw new Error(`Missing PERMIT_API_KEY: ${API_KEY_HINT}`);
  return {
    apiKey,
    apiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
    pdpUrl: url(env, 'PERMIT_PDP_URL', 'http://localhost:7766'),
    opaUrl: url(env, 'OPA_URL', 'http://localhost:8181'),
  };
}
