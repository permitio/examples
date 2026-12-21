import Head from 'next/head';
import dynamic from 'next/dynamic';
import { useEffect } from 'react';
import { redirectToAuth } from 'supertokens-auth-react';
import { EmailPasswordPreBuiltUI } from 'supertokens-auth-react/recipe/emailpassword/prebuiltui';
import { canHandleRoute, getRoutingComponent } from 'supertokens-auth-react/ui';

const preBuiltUIs = [EmailPasswordPreBuiltUI];

// SuperTokens' sign-in and sign-up form reads the browser's location, so it renders client-side.
const SuperTokensRoutes = dynamic(
  async () =>
    function SuperTokensRoutes() {
      return getRoutingComponent(preBuiltUIs);
    },
  { ssr: false },
);

export default function Auth() {
  useEffect(() => {
    if (!canHandleRoute(preBuiltUIs)) void redirectToAuth({ redirectBack: false });
  }, []);

  return (
    <main className="page">
      <Head>
        <title>Sign in with SuperTokens</title>
      </Head>
      <SuperTokensRoutes />
    </main>
  );
}
