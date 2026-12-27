'use client';

import { Button } from '@/components/Button';
import { useElementsSession } from '@/components/ElementsSession';
import { ErrorPanel } from '@/components/ErrorPanel';
import { LogoutResult } from '@/components/LogoutResult';
import { Source } from '@/components/Source';
import { Step } from '@/components/Step';
import { OIDC_USER } from '@/lib/oidc';

/** The last step of an element page: the sign-out. */
export function LogoutStep() {
  const { selection, state, logOut } = useElementsSession();
  return (
    <Step
      number={4}
      title="Log the user out"
      description="Call logout() when your user signs out, and end your app's own session too."
    >
      <Source of="signOut" />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {/* Also after a login that failed: the session of an earlier login can still be there. */}
        <Button
          onClick={logOut}
          disabled={state.status === 'loading' || state.status === 'logging-out'}
        >
          {selection.user === OIDC_USER ? 'Sign out' : 'Log out'}
        </Button>
        {/* A private browser login has no session cookie, so a new page has nothing to end. */}
        {selection.method === 'supportsPrivateBrowser' ? null : (
          // oxlint-disable-next-line next/no-html-link-for-pages -- A new page knows of no login.
          <a href="/logout" className="underline">
            Reload, then log out
          </a>
        )}
      </div>
      {state.status === 'logged-out' ? <LogoutResult isConfirmed={state.isConfirmed} /> : null}
      {state.status === 'logout-failed' ? (
        <div className="mt-4">
          <ErrorPanel error={state.error} />
        </div>
      ) : null}
    </Step>
  );
}
