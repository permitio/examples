import type { JsonWebKey } from 'node:crypto';
import { z } from 'zod';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';
import type { ApiRequest, EnvironmentScope, PermitRestClient } from '@/setup/permit-rest';

const environmentPath = ({ project, environment }: EnvironmentScope) =>
  `/v2/projects/${project}/envs/${environment}`;

/**
 * The environment update that makes the app's public key the JWKS Permit verifies frontendOnly
 * logins with, the issuer and audience pinned to the app's.
 */
export function jwksRequest(scope: EnvironmentScope, jwks: { keys: JsonWebKey[] }): ApiRequest {
  return {
    method: 'PATCH',
    path: environmentPath(scope),
    body: { jwks: { jwks, issuer: JWT_ISSUER, audience: JWT_AUDIENCE } },
  };
}

const environment = z.object({
  jwks: z
    .object({
      url: z.string().nullish(),
      jwks: z.object({ keys: z.array(z.object({ kid: z.string().optional() })) }).nullish(),
    })
    .nullish(),
});

/**
 * What setup replaces in the environment's JWKS config: a JWKS URL, or keys other than the app's.
 * Empty when there is no config, or it already holds only the app's key.
 */
export function replacedJwks(current: unknown, kid: string): string[] {
  const config = environment.parse(current).jwks;
  if (config === undefined || config === null) return [];
  const replaced = config.url ? [`the JWKS URL ${config.url}`] : [];
  for (const key of config.jwks?.keys ?? []) {
    if (key.kid !== kid) replaced.push(`the key ${key.kid ?? '(no kid)'}`);
  }
  return replaced;
}

/** Publishes the JWKS, and warns about a JWKS config it replaces. */
export async function publishJwks(
  client: PermitRestClient,
  scope: EnvironmentScope,
  jwks: { keys: JsonWebKey[] },
  kid: string,
): Promise<void> {
  const { body } = await client.send({ method: 'GET', path: environmentPath(scope) });
  const replaced = replacedJwks(body, kid);
  if (replaced.length > 0) {
    console.warn(`Replacing this environment's JWKS config, which had ${replaced.join(', ')}.`);
  }
  await client.send(jwksRequest(scope, jwks));
}
