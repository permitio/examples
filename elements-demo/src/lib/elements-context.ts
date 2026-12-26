import type { DeploymentOptions } from '@permitio/permit-js';
import { connection } from 'next/server';
import { deploymentSettings, oidcSettings, signingKeyPath } from '@/lib/env';
import { describeError } from '@/lib/http';
import { readSigningKey } from '@/lib/jwt';
import type { OidcClientSettings } from '@/lib/oidc';
import { getEnvironmentId } from '@/lib/permit';

/** What the browser needs to log in to the Elements and show them. */
export interface ElementsContext {
  envId: string;
  /** The addresses of Permit, in one object that every call of the Elements SDK gets. */
  deployment: DeploymentOptions;
  /** The key id of the app's signing key, or null when setup has not created it. */
  kid: string | null;
  /** The OIDC provider users may sign in with, or null when the sign-in is not configured. */
  oidc: OidcClientSettings | null;
}

/** What a page needs that calls the Elements SDK without a login. */
export type PermitEnvironment = Pick<ElementsContext, 'envId' | 'deployment'>;

function oidcClientSettings(): OidcClientSettings | null {
  const settings = oidcSettings();
  return settings === null ? null : { issuer: settings.issuer, clientId: settings.clientId };
}

function signingKeyId(): string | null {
  try {
    return readSigningKey(signingKeyPath()).kid;
  } catch (error) {
    console.error(`[elements] ${describeError(error)}`);
    return null;
  }
}

async function environmentId(): Promise<string | null> {
  try {
    return await getEnvironmentId();
  } catch (error) {
    console.error(`[elements] Could not read the environment id: ${describeError(error)}`);
    return null;
  }
}

/**
 * Read per request: the settings come from the environment, not from the build. Null when Permit
 * could not be asked for the environment's id.
 */
export async function loadElementsContext(): Promise<ElementsContext | null> {
  await connection();
  const envId = await environmentId();
  if (envId === null) return null;
  return {
    envId,
    deployment: deploymentSettings(),
    kid: signingKeyId(),
    oidc: oidcClientSettings(),
  };
}
