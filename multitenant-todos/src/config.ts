/** The app's settings, from its environment. Errors name a variable, never its value. */

/** Where the app and the setup find Permit. */
export interface PermitConfig {
  apiKey: string;
  apiUrl: string;
  pdpUrl: string;
}

/** The Auth0 tenant and API the app trusts. */
export interface AuthConfig {
  /** The tenant's base URL, such as `https://example.us.auth0.com`, with no trailing slash. */
  baseUrl: string;
  /** What the browser's Auth0 SDK takes as `domain`: the base URL as written in AUTH0_DOMAIN. */
  domain: string;
  clientId: string;
  audience: string;
}

export interface AppConfig {
  port: number;
  dbPath: string;
}

type Env = NodeJS.ProcessEnv;

const API_KEY_HINT = 'set PERMIT_API_KEY to an environment API key from Permit (see .env.example)';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function url(env: Env, name: string, fallback: string): string {
  const value = env[name]?.trim() || fallback;
  const protocol = URL.parse(value)?.protocol;
  if (protocol !== 'http:' && protocol !== 'https:')
    throw new Error(`Invalid ${name}: expected a URL such as ${fallback}`);
  return value.replace(/\/+$/, '');
}

function required(env: Env, name: string, hint: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}: ${hint}`);
  return value;
}

export function loadPermitConfig(env: Env = process.env): PermitConfig {
  return {
    apiKey: required(env, 'PERMIT_API_KEY', API_KEY_HINT),
    apiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
    pdpUrl: url(env, 'PERMIT_PDP_URL', 'http://localhost:7766'),
  };
}

/**
 * The Auth0 tenant's base URL from AUTH0_DOMAIN: a bare domain gets `https://`. Plain `http://` is
 * accepted only for localhost, where the browser test's stand-in for Auth0 runs.
 */
export function auth0BaseUrl(domain: string): string {
  const withScheme = /^https?:\/\//i.test(domain) ? domain : `https://${domain}`;
  const parsed = URL.parse(withScheme);
  if (parsed === null || parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '')
    throw new Error('Invalid AUTH0_DOMAIN: expected a domain such as example.us.auth0.com');
  if (parsed.protocol === 'http:' && !LOCAL_HOSTS.has(parsed.hostname))
    throw new Error('Invalid AUTH0_DOMAIN: use https, or http only for localhost');
  return parsed.origin;
}

export function loadAuthConfig(env: Env = process.env): AuthConfig {
  const domain = required(env, 'AUTH0_DOMAIN', 'set it to your Auth0 tenant domain').replace(
    /\/+$/,
    '',
  );
  return {
    baseUrl: auth0BaseUrl(domain),
    domain,
    clientId: required(env, 'AUTH0_CLIENT_ID', "set it to the Auth0 application's Client ID"),
    audience: required(env, 'AUTH0_AUDIENCE', "set it to the Auth0 API's Identifier"),
  };
}

export function loadAppConfig(env: Env = process.env): AppConfig {
  const raw = env['PORT']?.trim() || '3000';
  const port = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Invalid PORT: expected a port number from 1 to 65535');
  return { port, dbPath: env['DB_PATH']?.trim() || 'data/todos.sqlite' };
}
