/** The app's settings, from its environment. Errors name a variable, never its value. */
export interface AppConfig {
  apiKey: string;
  pdpUrl: string;
  /** Unset: a keyword classifier stands in for OpenAI. */
  openaiApiKey: string | undefined;
  openaiModel: string;
}

/** The setup script's settings. */
export interface SetupConfig {
  apiKey: string;
  apiUrl: string;
  /** Setup waits until this PDP answers as the policy it wrote says. */
  pdpUrl: string;
}

/** Used when OPENAI_MODEL is not set. Any model with Structured Outputs works. */
export const DEFAULT_OPENAI_MODEL = 'gpt-6-luna';

const API_KEY_HINT = 'set PERMIT_API_KEY to an environment API key from Permit (see .env.example)';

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
  return value;
}

function pdpUrl(env: NodeJS.ProcessEnv): string {
  return url(env, 'PDP_URL', 'http://localhost:7766');
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    apiKey: apiKey(env),
    pdpUrl: pdpUrl(env),
    openaiApiKey: env['OPENAI_API_KEY']?.trim() || undefined,
    openaiModel: env['OPENAI_MODEL']?.trim() || DEFAULT_OPENAI_MODEL,
  };
}

export function loadSetupConfig(env: NodeJS.ProcessEnv = process.env): SetupConfig {
  return {
    apiKey: apiKey(env),
    apiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io'),
    pdpUrl: pdpUrl(env),
  };
}
