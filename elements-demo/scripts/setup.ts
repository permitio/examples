import { oidcSettings, permitSettings, signingKeyPath } from '@/lib/env';
import { describeError } from '@/lib/http';
import { ensureSigningKey, publicJwks } from '@/lib/jwt';
import { fetchSigningKeys } from '@/lib/oidc-server';
import { PERSONAS } from '@/lib/personas';
import { configureElements } from '@/setup/elements';
import { appJwksConfig, publishJwks, withOidcProvider } from '@/setup/jwks';
import { environmentScope, PermitRestClient } from '@/setup/permit-rest';
import { seedRequests } from '@/setup/seed';

/**
 * Sets up the example in the Permit environment of PERMIT_API_KEY:
 *
 * 1. The app's JWT signing key (kept in JWT_SIGNING_KEY_PATH), and its public half as the
 *    environment's JWKS, so Permit can verify the frontendOnly logins. With OIDC_ISSUER and
 *    OIDC_CLIENT_ID set, the OIDC provider's signing keys too, so Permit accepts its ID tokens.
 * 2. The policy (a `document` resource, three roles), the tenant, and the demo users with their roles.
 * 3. The three Permit Elements.
 *
 * Every step can run again: the key is kept, and the API calls are upserts.
 */
async function main(): Promise<void> {
  const { apiKey, apiUrl } = permitSettings();
  const client = new PermitRestClient(apiUrl, apiKey);
  const scope = await environmentScope(client);
  console.info(
    `Setting up environment ${scope.environment} (project ${scope.project}) at ${apiUrl}`,
  );

  const key = await ensureSigningKey(signingKeyPath());
  let jwks = appJwksConfig(publicJwks(key));
  const oidc = oidcSettings();
  if (oidc !== null) {
    const keys = await fetchSigningKeys(oidc);
    console.info(`Adding ${keys.length} signing key(s) of the OIDC provider ${oidc.issuer}`);
    jwks = withOidcProvider(jwks, { issuer: oidc.issuer, clientId: oidc.clientId, keys });
  }
  console.info(`Publishing the JWKS of signing key ${key.kid}`);
  await publishJwks(client, scope, jwks);

  console.info('Creating the policy, the tenant and the demo users');
  await client.sendAll(seedRequests(scope, PERSONAS));

  console.info('Configuring the Permit Elements');
  await configureElements(client, scope);

  console.info(`Setup done. Demo users: ${PERSONAS.map(({ key: user }) => user).join(', ')}`);
}

main().catch((error: unknown) => {
  console.error(`Setup failed: ${describeError(error)}`);
  process.exitCode = 1;
});
