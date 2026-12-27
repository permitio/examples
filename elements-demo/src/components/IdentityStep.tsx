'use client';

import type { LoginMethod } from '@permitio/permit-js';
import { Code } from '@/components/Code';
import { useElementsSession } from '@/components/ElementsSession';
import { Notice } from '@/components/Notice';
import { Source } from '@/components/Source';
import { Step } from '@/components/Step';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';
import { viewJwt } from '@/lib/jwt-view';
import { OIDC_USER } from '@/lib/oidc';

function JwtDetails({ token }: { token: string }) {
  const jwt = viewJwt(token);
  if (jwt === undefined) return null;
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <div>
        <p className="mb-1 text-xs font-medium text-zinc-500">Header</p>
        <Code>{JSON.stringify(jwt.header, null, 2)}</Code>
      </div>
      <div>
        <p className="mb-1 text-xs font-medium text-zinc-500">Claims</p>
        <Code>{JSON.stringify(jwt.claims, null, 2)}</Code>
      </div>
    </div>
  );
}

/** The keys Permit verifies the user's JWT with, for the frontendOnly login. */
function JwksText() {
  const { selection, kid, oidc } = useElementsSession();
  if (selection.user === OIDC_USER && oidc !== null) {
    return (
      <p className="mb-4 text-sm wrap-anywhere">
        Setup added the signing keys of your OIDC provider to the environment&apos;s JWKS, with its
        issuer <code className="font-mono">{oidc.issuer}</code> and the app&apos;s client ID{' '}
        <code className="font-mono">{oidc.clientId}</code> as the audience pinned. The JWT is the ID
        token the provider issued when you signed in; its <code className="font-mono">sub</code> is
        your Permit user key.
      </p>
    );
  }
  if (kid === null) {
    return (
      <Notice tone="warning">
        There is no signing key yet. Run setup: it creates the key, and publishes its public half as
        this environment&apos;s JWKS.
      </Notice>
    );
  }
  return (
    <p className="mb-4 text-sm wrap-anywhere">
      Setup published the public key <code className="font-mono">{kid}</code> as the
      environment&apos;s JWKS, with the issuer <code className="font-mono">{JWT_ISSUER}</code> and
      the audience <code className="font-mono">{JWT_AUDIENCE}</code> pinned. The app signs each demo
      user&apos;s JWT with the private key, as your identity provider would.
    </p>
  );
}

/** How the user's JWT reaches the login route, for each method that needs the route. */
const JWT_TRANSPORT: Record<Exclude<LoginMethod, 'frontendOnly'>, string> = {
  cookie:
    'The app keeps the signed-in user’s JWT in its session cookie. The Elements SDK opens the ' +
    'route in a hidden iframe, so the browser sends the cookie with it.',
  bearer:
    'The Elements SDK posts the tenant to the route, with the signed-in user’s JWT in the ' +
    'Authorization header.',
  header:
    'The Elements SDK posts the tenant to the route, with the signed-in user’s JWT in the ' +
    'X-Demo-Session header.',
  supportsPrivateBrowser:
    'The Elements SDK posts the tenant to the route, with the signed-in user’s JWT in the ' +
    'Authorization header. The route answers a token for the element, not a login URL.',
};

/** The first step of an element page: what tells Permit who the user is. */
export function IdentityStep() {
  const { selection, jwt } = useElementsSession();
  const { method } = selection;
  const details = jwt === undefined ? null : <JwtDetails token={jwt} />;
  if (method === 'frontendOnly') {
    return (
      <Step
        number={1}
        title="Verify the user's JWT with a JWKS"
        description="Permit checks the JWT your frontend sends with the JWKS configured on the environment."
      >
        <JwksText />
        {details}
      </Step>
    );
  }
  return (
    <Step
      number={1}
      title="Add a login route to your server"
      description="The route finds the signed-in user, checks the tenant, and asks Permit for a login."
    >
      <Source of={method === 'supportsPrivateBrowser' ? 'privateLoginRoute' : 'loginRoute'} />
      <Source of="loginAs" />
      <p className="mb-4 text-sm">{JWT_TRANSPORT[method]}</p>
      {details}
    </Step>
  );
}
