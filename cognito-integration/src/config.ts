/** Where the app finds the Cognito user pool that signs its users in. */
export interface CognitoConfig {
  /** Such as `us-east-1_AbCdEf123`. The region is its first part. */
  userPoolId: string;
  /** The app client: a public client (no secret) with the authorization code flow. */
  clientId: string;
  /** The user pool's domain, such as `https://my-app.auth.us-east-1.amazoncognito.com`. */
  domain: string;
}

/** The app's settings, from its environment. Errors name a variable, never its value. */
export interface AppConfig {
  port: number;
  apiKey: string;
  apiUrl: string;
  pdpUrl: string;
  cognito: CognitoConfig;
}

/** The setup script's settings. */
export interface SetupConfig {
  apiKey: string;
  apiUrl: string;
}

const API_KEY_HINT = 'set PERMIT_API_KEY to an environment API key from Permit (see .env.example)';
const USER_POOL_ID = /^[a-z]{2}(-[a-z]+)+-\d_[0-9A-Za-z]+$/;

function apiKey(env: NodeJS.ProcessEnv): string {
  const value = env['PERMIT_API_KEY']?.trim();
  if (!value) throw new Error(`Missing PERMIT_API_KEY: ${API_KEY_HINT}`);
  return value;
}

function url(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const value = env[name]?.trim() || fallback;
  const protocol = URL.parse(value)?.protocol;
  if (protocol !== 'http:' && protocol !== 'https:')
    throw new Error(`Invalid ${name}: expected an http(s) URL such as ${fallback}`);
  return value.replace(/\/+$/, '');
}

function required(env: NodeJS.ProcessEnv, name: string, hint: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}: ${hint} (see .env.example)`);
  return value;
}

function port(env: NodeJS.ProcessEnv): number {
  const raw = env['PORT']?.trim();
  if (!raw) return 3000;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error('Invalid PORT: expected a port number from 1 to 65535');
  return value;
}

function cognito(env: NodeJS.ProcessEnv): CognitoConfig {
  const userPoolId = required(env, 'COGNITO_USER_POOL_ID', 'set it to your user pool ID');
  if (!USER_POOL_ID.test(userPoolId))
    throw new Error('Invalid COGNITO_USER_POOL_ID: expected an ID such as us-east-1_AbCdEf123');
  const clientId = required(env, 'COGNITO_CLIENT_ID', "set it to your app client's ID");
  required(env, 'COGNITO_DOMAIN', "set it to your user pool's domain");
  const domain = url(env, 'COGNITO_DOMAIN', 'https://my-app.auth.us-east-1.amazoncognito.com');
  if (!domain.startsWith('https://'))
    throw new Error('Invalid COGNITO_DOMAIN: Cognito domains are https URLs');
  // The domain goes into the page's Content-Security-Policy, so it may hold no path or query.
  if (new URL(domain).origin !== domain)
    throw new Error(
      'Invalid COGNITO_DOMAIN: expected only the scheme and host, such as ' +
        'https://my-app.auth.us-east-1.amazoncognito.com',
    );
  return { userPoolId, clientId, domain };
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: port(env),
    apiKey: apiKey(env),
    apiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
    pdpUrl: url(env, 'PERMIT_PDP_URL', 'http://localhost:7766'),
    cognito: cognito(env),
  };
}

export function loadSetupConfig(env: NodeJS.ProcessEnv = process.env): SetupConfig {
  return {
    apiKey: apiKey(env),
    apiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
  };
}
