import type { DeploymentOptions } from '@permitio/permit-js';

/** Environment variables, as `process.env` holds them. */
export type Env = Readonly<Record<string, string | undefined>>;

const DEFAULT_PERMIT_API_URL = 'https://api.permit.io';
const DEFAULT_PDP_URL = 'http://localhost:7766';
const DEFAULT_KEY_PATH = 'data/jwt-signing-key.json';

/** A variable's value, or undefined when it is unset or blank. */
function read(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

/** A required variable's value; throws with the variable's name when it is missing. */
export function required(env: Env, name: string): string {
  const value = read(env, name);
  if (value === undefined) {
    throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

function withoutTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

export interface PermitSettings {
  apiKey: string;
  apiUrl: string;
  pdpUrl: string;
}

export function permitSettings(env: Env = process.env): PermitSettings {
  return {
    apiKey: required(env, 'PERMIT_API_KEY'),
    apiUrl: withoutTrailingSlash(read(env, 'PERMIT_API_URL') ?? DEFAULT_PERMIT_API_URL),
    pdpUrl: withoutTrailingSlash(read(env, 'PERMIT_PDP_URL') ?? DEFAULT_PDP_URL),
  };
}

/**
 * The file that holds the private key the app signs user JWTs with. Setup creates it and publishes
 * its public half as the environment's JWKS.
 */
export function signingKeyPath(env: Env = process.env): string {
  return read(env, 'JWT_SIGNING_KEY_PATH') ?? DEFAULT_KEY_PATH;
}

/** The OpenID Connect provider users may sign in with, besides the demo users. */
export interface OidcSettings {
  /**
   * The provider's issuer, exactly as its tokens' `iss` claim holds it (an Auth0 issuer ends in
   * `/`). The browser reads the provider's discovery document under it.
   */
  issuer: string;
  /** The app's client ID at the provider: the `aud` of the ID tokens it issues to the app. */
  clientId: string;
  /**
   * Where the server fetches the provider's signing keys, when it can't reach them through the
   * issuer's discovery document (a provider on your machine, with the app in Docker).
   */
  jwksUrl: string | undefined;
}

/**
 * The OIDC sign-in settings, or null when OIDC_ISSUER and OIDC_CLIENT_ID are both unset: the
 * sign-in is opt-in. Setting only one of them is a mistake, so it throws.
 */
export function oidcSettings(env: Env = process.env): OidcSettings | null {
  const issuer = read(env, 'OIDC_ISSUER');
  const clientId = read(env, 'OIDC_CLIENT_ID');
  if (issuer === undefined && clientId === undefined) return null;
  if (issuer === undefined || clientId === undefined) {
    throw new Error(
      'Set both OIDC_ISSUER and OIDC_CLIENT_ID to sign in with an OIDC provider, or neither.',
    );
  }
  return { issuer, clientId, jwksUrl: read(env, 'OIDC_JWKS_URL') };
}

/**
 * Where the browser reaches Permit: the addresses that every call of the Elements SDK gets. An
 * address that isn't set stays undefined, and the SDK uses Permit's cloud. A default here would
 * hide that another deployment has only one of its two addresses, which `login()` reports. With
 * neither address set, PERMIT_API_URL goes to the SDK, so that `login()` reports it when it is
 * another deployment's.
 */
export function deploymentSettings(env: Env = process.env): DeploymentOptions {
  const embedUrl = read(env, 'PERMIT_ELEMENTS_URL');
  const fallback = embedUrl === undefined ? read(env, 'PERMIT_API_URL') : undefined;
  return { permitApiUrl: read(env, 'PERMIT_ELEMENTS_API_URL') ?? fallback, embedUrl };
}
