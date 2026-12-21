import type { JsonWebKey } from 'node:crypto';
import { z } from 'zod';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';
import type { ApiRequest, EnvironmentScope, PermitRestClient } from '@/setup/permit-rest';

const environmentPath = ({ project, environment }: EnvironmentScope) =>
  `/v2/projects/${project}/envs/${environment}`;

/** The keys Permit verifies frontendOnly logins with, and the issuers and audiences it accepts. */
export interface JwksConfig {
  keys: JsonWebKey[];
  issuers: string[];
  audiences: string[];
}

/** The app's own key, which signs the demo users' JWTs, with the app's issuer and audience. */
export function appJwksConfig(jwks: { keys: JsonWebKey[] }): JwksConfig {
  return { keys: jwks.keys, issuers: [JWT_ISSUER], audiences: [JWT_AUDIENCE] };
}

/**
 * The app's config with an OIDC provider's keys added, so Permit accepts both the demo users' JWTs
 * and the ID tokens the provider issues to the app (issuer: the provider's, audience: the app's
 * client ID).
 */
export function withOidcProvider(
  config: JwksConfig,
  provider: { issuer: string; clientId: string; keys: JsonWebKey[] },
): JwksConfig {
  return {
    keys: [...config.keys, ...provider.keys],
    issuers: [...config.issuers, provider.issuer],
    audiences: [...config.audiences, provider.clientId],
  };
}

/** One value as itself, several as a list: Permit's JWKS config takes either. */
const oneOrList = (values: string[]) => (values.length === 1 ? values[0] : values);

/** The environment update that sets the JWKS Permit verifies frontendOnly logins with. */
export function jwksRequest(scope: EnvironmentScope, config: JwksConfig): ApiRequest {
  return {
    method: 'PATCH',
    path: environmentPath(scope),
    body: {
      jwks: {
        jwks: { keys: config.keys },
        issuer: oneOrList(config.issuers),
        audience: oneOrList(config.audiences),
      },
    },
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
 * What setup replaces in the environment's JWKS config: a JWKS URL, or keys other than `kids`.
 * Empty when there is no config, or it holds only those keys.
 */
export function replacedJwks(current: unknown, kids: readonly string[]): string[] {
  const config = environment.parse(current).jwks;
  if (config === undefined || config === null) return [];
  const replaced = config.url ? [`the JWKS URL ${config.url}`] : [];
  for (const key of config.jwks?.keys ?? []) {
    if (key.kid === undefined || !kids.includes(key.kid)) {
      replaced.push(`the key ${key.kid ?? '(no kid)'}`);
    }
  }
  return replaced;
}

/** Publishes the JWKS config, and warns about a JWKS config it replaces. */
export async function publishJwks(
  client: PermitRestClient,
  scope: EnvironmentScope,
  config: JwksConfig,
): Promise<void> {
  const { body } = await client.send({ method: 'GET', path: environmentPath(scope) });
  const kids = config.keys.flatMap(({ kid }) => (typeof kid === 'string' ? [kid] : []));
  const replaced = replacedJwks(body, kids);
  if (replaced.length > 0) {
    console.warn(`Replacing this environment's JWKS config, which had ${replaced.join(', ')}.`);
  }
  await client.send(jwksRequest(scope, config));
}
