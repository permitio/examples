'use client';

import { useState } from 'react';
import { Button } from '@/components/Button';
import { ErrorPanel } from '@/components/ErrorPanel';
import { LogoutResult } from '@/components/LogoutResult';
import { Source } from '@/components/Source';
import { signOut } from '@/elements/sign-out';
import type { PermitEnvironment } from '@/lib/elements-context';

type State =
  | { status: 'idle' | 'logging-out' }
  | { status: 'logged-out'; isConfirmed: boolean }
  | { status: 'failed'; error: unknown };

/** Signs out on a page that has not called `login()`, as after a reload. */
export function LogoutPage({ envId, deployment }: PermitEnvironment) {
  const [state, setState] = useState<State>({ status: 'idle' });
  const logOut = () => {
    setState({ status: 'logging-out' });
    signOut(envId, deployment).then(
      (isConfirmed) => setState({ status: 'logged-out', isConfirmed }),
      (error: unknown) => setState({ status: 'failed', error }),
    );
  };
  return (
    <>
      <p className="mb-6 text-zinc-500 dark:text-zinc-400">
        This page has not called login(), as after a reload. With the id of the environment,
        logout() ends the session that an earlier page opened.
      </p>
      <Source of="signOut" />
      <Button onClick={logOut} disabled={state.status === 'logging-out'}>
        Log out
      </Button>
      {state.status === 'logged-out' ? <LogoutResult isConfirmed={state.isConfirmed} /> : null}
      {state.status === 'failed' ? <ErrorPanel error={state.error} /> : null}
    </>
  );
}
