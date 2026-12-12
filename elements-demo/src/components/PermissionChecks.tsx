'use client';

import { useState } from 'react';
import { z } from 'zod';
import { OIDC_USER, type Identity } from '@/lib/oidc';
import { browserContext, readSession } from '@/lib/oidc-browser';
import { DOCUMENT_ACTIONS } from '@/lib/personas';

const answer = z.object({
  permissions: z.object({ read: z.boolean(), update: z.boolean(), delete: z.boolean() }),
});

type Checks =
  | { status: 'idle' | 'loading' }
  | { status: 'done'; permissions: z.infer<typeof answer>['permissions'] }
  | { status: 'failed'; error: string };

/**
 * The permission check request: a demo user by key, or the user signed in with OIDC by their ID
 * token, which the server verifies.
 */
function checkRequest(identity: Identity): Request {
  if (identity.kind === 'demo') {
    return new Request(`/api/permissions?user=${encodeURIComponent(identity.user)}`);
  }
  const session = readSession(browserContext());
  if (session === null) throw new Error('Sign in first: there is no signed-in user to check.');
  return new Request('/api/permissions', {
    headers: { Authorization: `Bearer ${session.idToken}` },
  });
}

/**
 * Asks the local PDP what the user may do to a document. A role changed in the User Management
 * element changes the answer once the PDP syncs, and each check shows up in the Audit Logs
 * element.
 */
export function PermissionChecks({ identity }: { identity: Identity }) {
  const user = identity.kind === 'oidc' ? OIDC_USER : identity.user;
  const [checks, setChecks] = useState<{ user: string; state: Checks } | null>(null);
  const state: Checks = checks?.user === user ? checks.state : { status: 'idle' };

  const run = async () => {
    setChecks({ user, state: { status: 'loading' } });
    try {
      const response = await fetch(checkRequest(identity));
      if (!response.ok) throw new Error(`The permission check failed with HTTP ${response.status}`);
      const { permissions } = answer.parse(await response.json());
      setChecks({ user, state: { status: 'done', permissions } });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setChecks({ user, state: { status: 'failed', error: message } });
    }
  };

  return (
    <section className="mb-6 rounded-lg border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="text-xl font-semibold">Check with the PDP</h2>
      <p className="mt-1 mb-4 text-sm text-zinc-500 dark:text-zinc-400">
        What the user may do to a document, as the local PDP decides it. Change a role in the User
        Management element, then check again.
      </p>
      <button
        type="button"
        onClick={() => void run()}
        disabled={state.status === 'loading'}
        className="mb-4 rounded-md bg-violet-600 px-3 py-1.5 text-sm text-white hover:bg-violet-700 disabled:opacity-50"
      >
        {state.status === 'loading' ? 'Checking…' : 'Check document permissions'}
      </button>
      {state.status === 'done' ? (
        <ul className="flex gap-3 text-sm">
          {DOCUMENT_ACTIONS.map((action) => (
            <li
              key={action}
              className={
                state.permissions[action]
                  ? 'rounded-md bg-emerald-100 px-3 py-1 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'
                  : 'rounded-md bg-red-100 px-3 py-1 text-red-900 dark:bg-red-950 dark:text-red-200'
              }
            >
              {action}: {state.permissions[action] ? 'allowed' : 'denied'}
            </li>
          ))}
        </ul>
      ) : null}
      {state.status === 'failed' ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {state.error}
        </p>
      ) : null}
    </section>
  );
}
