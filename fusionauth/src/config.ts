import { randomBytes } from 'node:crypto';

/** Where the app finds FusionAuth, and the OAuth client FusionAuth's Kickstart created for it. */
export interface FusionAuthConfig {
  /** FusionAuth's address as the browser opens it: the login and logout pages. */
  url: string;
  /** FusionAuth's address from the app: the token exchange and the user info. */
  internalUrl: string;
  clientId: string;
  clientSecret: string;
}

/** The app's settings, from its environment. Errors name a variable, never its value. */
export interface AppConfig {
  port: number;
  /** The app's address as the browser opens it. FusionAuth redirects back to it. */
  appUrl: string;
  permitApiKey: string;
  /** Permit's REST API: the webhook writes new users there. */
  permitApiUrl: string;
  pdpUrl: string;
  fusionAuth: FusionAuthConfig;
  /** FusionAuth sends it in the `Authorization` header of each webhook call. */
  webhookSecret: string;
  sessionSecret: string;
}

/** The setup script's settings. */
export interface SetupConfig {
  permitApiKey: string;
  permitApiUrl: string;
  /** Setup reads FusionAuth's users through its API, to add the existing ones to Permit. */
  fusionAuthUrl: string;
  fusionAuthApiKey: string;
}

/** The application Kickstart creates (`kickstart/kickstart.json`). Its ID is its OAuth client ID. */
export const KICKSTART_CLIENT_ID = 'c8a3f2a4-5d0e-4a8e-9a4c-6f1b2e7d9c01';

type Env = Readonly<Record<string, string | undefined>>;

function required(env: Env, name: string, hint: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}: ${hint}`);
  return value;
}

function permitApiKey(env: Env): string {
  return required(
    env,
    'PERMIT_API_KEY',
    'set it to an environment API key from Permit (see .env.example)',
  );
}

function url(env: Env, name: string, fallback: string): string {
  const value = env[name]?.trim() || fallback;
  const protocol = URL.parse(value)?.protocol;
  if (protocol !== 'http:' && protocol !== 'https:')
    throw new Error(`Invalid ${name}: expected an http(s) URL such as ${fallback}`);
  return value.replace(/\/+$/, '');
}

function port(env: Env): number {
  const raw = env['PORT']?.trim();
  if (!raw) return 3000;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error('Invalid PORT: expected a port number from 1 to 65535');
  return value;
}

const FUSIONAUTH_HINT = 'set it to the value in .env.example, the one Kickstart gave FusionAuth';

export function loadAppConfig(env: Env = process.env): AppConfig {
  const fusionAuthUrl = url(env, 'FUSIONAUTH_URL', 'http://localhost:9011');
  return {
    port: port(env),
    appUrl: url(env, 'APP_URL', 'http://localhost:3000'),
    permitApiKey: permitApiKey(env),
    permitApiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
    pdpUrl: url(env, 'PERMIT_PDP_URL', 'http://localhost:7766'),
    fusionAuth: {
      url: fusionAuthUrl,
      internalUrl: url(env, 'FUSIONAUTH_INTERNAL_URL', fusionAuthUrl),
      clientId: env['FUSIONAUTH_CLIENT_ID']?.trim() || KICKSTART_CLIENT_ID,
      clientSecret: required(env, 'FUSIONAUTH_CLIENT_SECRET', FUSIONAUTH_HINT),
    },
    webhookSecret: required(env, 'FUSIONAUTH_WEBHOOK_SECRET', FUSIONAUTH_HINT),
    // Without one, sessions last until the app restarts.
    sessionSecret: env['SESSION_SECRET']?.trim() || randomBytes(32).toString('hex'),
  };
}

export function loadSetupConfig(env: Env = process.env): SetupConfig {
  const fusionAuthUrl = url(env, 'FUSIONAUTH_URL', 'http://localhost:9011');
  return {
    permitApiKey: permitApiKey(env),
    permitApiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
    fusionAuthUrl: url(env, 'FUSIONAUTH_INTERNAL_URL', fusionAuthUrl),
    fusionAuthApiKey: required(env, 'FUSIONAUTH_API_KEY', FUSIONAUTH_HINT),
  };
}
