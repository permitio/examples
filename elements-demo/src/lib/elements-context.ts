import { connection } from 'next/server';
import { elementsSettings, oidcSettings, signingKeyPath } from '@/lib/env';
import { describeError } from '@/lib/http';
import { readSigningKey } from '@/lib/jwt';
import type { OidcClientSettings } from '@/lib/oidc';
import { getEnvironmentId } from '@/lib/permit';

/** What the browser needs to log in to the Elements and load them. */
export interface ElementsContext {
  /** The environment id, or null when Permit could not be asked for it. */
  envId: string | null;
  embedUrl: string;
  apiUrl: string;
  /** The key id of the app's signing key, or null when setup has not created it. */
  kid: string | null;
  /** The OIDC provider users may sign in with, or null when the sign-in is not configured. */
  oidc: OidcClientSettings | null;
}

function oidcClientSettings(): OidcClientSettings | null {
  const settings = oidcSettings();
  return settings === null ? null : { issuer: settings.issuer, clientId: settings.clientId };
}

async function environmentId(): Promise<string | null> {
  try {
    return await getEnvironmentId();
  } catch (error) {
    console.error(`[elements] Could not read the environment id: ${describeError(error)}`);
    return null;
  }
}

function signingKeyId(): string | null {
  try {
    return readSigningKey(signingKeyPath()).kid;
  } catch (error) {
    console.error(`[elements] ${describeError(error)}`);
    return null;
  }
}

/** Read per request: the settings come from the environment, not from the build. */
export async function loadElementsContext(): Promise<ElementsContext> {
  await connection();
  return {
    envId: await environmentId(),
    kid: signingKeyId(),
    oidc: oidcClientSettings(),
    ...elementsSettings(),
  };
}
