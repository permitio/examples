import { connection } from 'next/server';
import { OidcCallback } from '@/components/OidcCallback';
import { oidcSettings } from '@/lib/env';

export default async function Page() {
  await connection();
  const settings = oidcSettings();
  return (
    <>
      <h1 className="mb-4 text-3xl font-bold">Signing in</h1>
      {settings === null ? (
        <p role="alert">OIDC sign-in is not configured: set OIDC_ISSUER and OIDC_CLIENT_ID.</p>
      ) : (
        <OidcCallback settings={{ issuer: settings.issuer, clientId: settings.clientId }} />
      )}
    </>
  );
}
