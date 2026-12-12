/** Where the app and the setup find Permit. */
export interface PermitConfig {
  apiKey: string;
  apiUrl: string;
  pdpUrl: string;
}

/** The app's settings, from its environment. Errors name a variable, never its value. */
export interface AppConfig {
  port: number;
  mongodbUri: string;
}

const API_KEY_HINT = 'set PERMIT_API_KEY to an environment API key from Permit (see .env.example)';
const MIN_SECRET_LENGTH = 32;

function url(env: NodeJS.ProcessEnv, name: string, fallback: string, protocols: string[]): string {
  const value = env[name]?.trim() || fallback;
  const protocol = URL.parse(value)?.protocol;
  if (protocol === undefined || !protocols.includes(protocol))
    throw new Error(`Invalid ${name}: expected a URL such as ${fallback}`);
  return value.replace(/\/+$/, '');
}

function port(env: NodeJS.ProcessEnv): number {
  const raw = env['PORT']?.trim();
  if (!raw) return 3000;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error('Invalid PORT: expected a port number from 1 to 65535');
  return value;
}

export function loadPermitConfig(env: NodeJS.ProcessEnv = process.env): PermitConfig {
  const apiKey = env['PERMIT_API_KEY']?.trim();
  if (!apiKey) throw new Error(`Missing PERMIT_API_KEY: ${API_KEY_HINT}`);
  return {
    apiKey,
    apiUrl: url(env, 'PERMIT_API_URL', 'https://api.permit.io', ['http:', 'https:']),
    pdpUrl: url(env, 'PERMIT_PDP_URL', 'http://localhost:7766', ['http:', 'https:']),
  };
}

export function loadMongodbUri(env: NodeJS.ProcessEnv = process.env): string {
  return url(env, 'MONGODB_URI', 'mongodb://localhost:27017/support-desk?directConnection=true', [
    'mongodb:',
    'mongodb+srv:',
  ]);
}

/** The key that signs the app's session tokens (HS256). */
export function loadJwtSecret(env: NodeJS.ProcessEnv = process.env): Uint8Array {
  const secret = env['JWT_SECRET']?.trim() ?? '';
  if (secret.length < MIN_SECRET_LENGTH)
    throw new Error(
      `Missing or short JWT_SECRET: set it to at least ${MIN_SECRET_LENGTH} random characters, ` +
        'such as the output of `openssl rand -hex 32` (see .env.example)',
    );
  return new TextEncoder().encode(secret);
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return { port: port(env), mongodbUri: loadMongodbUri(env) };
}
