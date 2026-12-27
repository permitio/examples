import { oidcSettings, permitSettings, signingKeyPath } from '@/lib/env';
import { describeError } from '@/lib/http';
import { ensureSigningKey, publicJwks } from '@/lib/jwt';
import { fetchSigningKeys } from '@/lib/oidc-server';
import { PERSONAS } from '@/lib/personas';
import { configureElements } from '@/setup/elements';
import { inviteUser } from '@/setup/invitation';
import { appJwksConfig, publishJwks, withOidcProvider } from '@/setup/jwks';
import { environmentScope, PermitRestClient } from '@/setup/permit-rest';
import { seedRequests } from '@/setup/seed';

/**
 * Sets up the example in the Permit environment of PERMIT_API_KEY:
 *
 * 1. The app's JWT signing key (kept in JWT_SIGNING_KEY_PATH), and its public half as the
 *    environment's JWKS, so Permit can verify the frontendOnly logins. With OIDC_ISSUER and
 *    OIDC_CLIENT_ID set, the OIDC provider's signing keys too, so Permit accepts its ID tokens.
 * 2. The policy (a `document` resource, three roles in a tenant, two on a document), the tenants with
 *    a document in each, and the demo users with their roles.
 * 3. The Permit Elements.
 * 4. An invitation for each demo user who has no role yet.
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

  console.info('Creating the policy, the tenants and the demo users');
  const members = PERSONAS.filter(({ isInvited }) => !isInvited);
  const invited = PERSONAS.filter(({ isInvited }) => isInvited);
  await client.sendAll(seedRequests(scope, members));

  console.info('Configuring the Permit Elements');
  await configureElements(client, scope);

  for (const { key: email, firstName, lastName, roles } of invited) {
    for (const [tenant, role] of Object.entries(roles)) {
      const invitation = { email, firstName, lastName, role, tenant };
      const code = await inviteUser(client, scope, invitation);
      console.info(`Invited ${email}. Accept it in the app at /invite?invite_code=${code}`);
    }
  }

  console.info(`Setup done. Demo users: ${PERSONAS.map(({ key: user }) => user).join(', ')}`);
}

main().catch((error: unknown) => {
  console.error(`Setup failed: ${describeError(error)}`);
  process.exitCode = 1;
});
