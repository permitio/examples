'use client';

import { Button } from '@/components/Button';
import { useElementsSession } from '@/components/ElementsSession';
import { ErrorPanel } from '@/components/ErrorPanel';
import { Source } from '@/components/Source';
import { Step } from '@/components/Step';
import { OIDC_USER, type OidcClientSettings } from '@/lib/oidc';
import { browserContext, signInUrl } from '@/lib/oidc-browser';

/** Sends the browser to the provider's sign-in, to come back to this page. */
async function startSignIn(settings: OidcClientSettings): Promise<void> {
  const returnTo = `${window.location.pathname}${window.location.search}`;
  window.location.assign(await signInUrl(settings, returnTo, browserContext()));
}

const STATUS = {
  loading: 'Logging in…',
  'needs-sign-in': 'Sign in with your OIDC provider first.',
  ready: 'Logged in to Permit Elements.',
  'logging-out': 'Logging out…',
  'logged-out': 'Logged out.',
  failed: 'The login failed.',
  'logout-failed': 'The logout failed.',
} as const;

/** The second step of an element page: the login, and what went wrong with it. */
export function LoginStep() {
  const { selection, oidc, state, logIn, fail } = useElementsSession();
  const isOver = 'error' in state || state.status === 'logged-out';
  const canSignIn = 'error' in state || state.status === 'needs-sign-in';
  return (
    <Step
      number={2}
      title={`Log the user in with ${selection.method}`}
      description="Call login() when your user signs in or changes the tenant: once for the page, not once for each element."
    >
      <Source of={selection.method} />
      <div className="flex flex-wrap items-center gap-3">
        <span aria-live="polite" className="text-sm">
          {STATUS[state.status]}
        </span>
        {selection.user === OIDC_USER && oidc !== null
          ? canSignIn && (
              <Button onClick={() => void startSignIn(oidc).catch(fail)}>Sign in with OIDC</Button>
            )
          : isOver && <Button onClick={logIn}>Log in again</Button>}
      </div>
      {state.status === 'failed' ? (
        <div className="mt-4">
          <ErrorPanel error={state.error} />
        </div>
      ) : null}
    </Step>
  );
}
