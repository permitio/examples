/** Where the app finds the Stytch B2B project whose members it syncs. */
export interface StytchConfig {
  /** Such as `project-test-…`. With the secret, it signs the app's calls to Stytch's API. */
  projectId: string;
  secret: string;
  /** Stytch's API: https://test.stytch.com, https://api.stytch.com, or the mock's URL. */
  apiUrl: string;
  /** The webhook endpoint's signing secret, `whsec_…`, from the Stytch dashboard. */
  webhookSecret: string;
}

/** The app's settings, from its environment. Errors name a variable, never its value. */
export interface AppConfig {
  /** Stytch's webhooks arrive on this port. */
  port: number;
  /** The dashboard's port. Keep it private: the dashboard lists your members. */
  dashboardPort: number;
  /** The address the dashboard listens on: 127.0.0.1, or 0.0.0.0 in a container. */
  dashboardHost: string;
  permitApiKey: string;
  permitApiUrl: string;
  pdpUrl: string;
  stytch: StytchConfig;
}

/** The setup script's settings. */
export interface SetupConfig {
  permitApiKey: string;
  permitApiUrl: string;
}

/** The mock Stytch's settings: the same project credentials, and where to send its webhooks. */
export interface MockStytchConfig {
  port: number;
  projectId: string;
  secret: string;
  webhookSecret: string;
  webhookUrl: string;
}

type Env = NodeJS.ProcessEnv;

const WEBHOOK_SECRET = /^whsec_[A-Za-z0-9+/]+={0,2}$/;

function required(env: Env, name: string, hint: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}: ${hint} (see .env.example)`);
  return value;
}

function url(env: Env, name: string, fallback: string): string {
  const value = env[name]?.trim() || fallback;
  const protocol = URL.parse(value)?.protocol;
  if (protocol !== 'http:' && protocol !== 'https:')
    throw new Error(`Invalid ${name}: expected an http(s) URL such as ${fallback}`);
  return value.replace(/\/+$/, '');
}

function port(env: Env, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error(`Invalid ${name}: expected a port number from 1 to 65535`);
  return value;
}

function permitApiKey(env: Env): string {
  return required(env, 'PERMIT_API_KEY', 'set it to an environment API key from Permit');
}

function projectId(env: Env): string {
  const value = required(env, 'STYTCH_PROJECT_ID', "set it to your Stytch project's ID");
  if (!/^project-(test|live)-[0-9a-f-]+$/.test(value))
    throw new Error('Invalid STYTCH_PROJECT_ID: expected an ID such as project-test-…');
  return value;
}

function webhookSecret(env: Env): string {
  const value = required(
    env,
    'STYTCH_WEBHOOK_SECRET',
    "set it to the webhook endpoint's signing secret",
  );
  if (!WEBHOOK_SECRET.test(value))
    throw new Error('Invalid STYTCH_WEBHOOK_SECRET: expected a signing secret such as whsec_…');
  return value;
}

/** Live projects call api.stytch.com and test projects test.stytch.com, or STYTCH_API_URL. */
function stytch(env: Env): StytchConfig {
  const id = projectId(env);
  const fallback = id.startsWith('project-live-')
    ? 'https://api.stytch.com'
    : 'https://test.stytch.com';
  return {
    projectId: id,
    secret: required(env, 'STYTCH_SECRET', "set it to your Stytch project's secret"),
    apiUrl: url(env, 'STYTCH_API_URL', fallback),
    webhookSecret: webhookSecret(env),
  };
}

export function loadAppConfig(env: Env = process.env): AppConfig {
  const config = {
    port: port(env, 'PORT', 3000),
    dashboardPort: port(env, 'DASHBOARD_PORT', 3001),
    dashboardHost: env['DASHBOARD_HOST']?.trim() || '127.0.0.1',
    permitApiKey: permitApiKey(env),
    permitApiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
    pdpUrl: url(env, 'PERMIT_PDP_URL', 'http://localhost:7766'),
    stytch: stytch(env),
  };
  if (config.port === config.dashboardPort)
    throw new Error('Invalid DASHBOARD_PORT: it must differ from PORT, which takes the webhooks');
  return config;
}

export function loadSetupConfig(env: Env = process.env): SetupConfig {
  return {
    permitApiKey: permitApiKey(env),
    permitApiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
  };
}

export function loadMockStytchConfig(env: Env = process.env): MockStytchConfig {
  return {
    port: port(env, 'MOCK_STYTCH_PORT', 4010),
    projectId: projectId(env),
    secret: required(env, 'STYTCH_SECRET', 'set it to any value; the app must use the same one'),
    webhookSecret: webhookSecret(env),
    webhookUrl: url(env, 'MOCK_STYTCH_WEBHOOK_URL', 'http://localhost:3000/webhooks/stytch'),
  };
}
