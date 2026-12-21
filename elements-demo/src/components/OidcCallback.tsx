'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { OidcClientSettings } from '@/lib/oidc';
import { browserContext, completeSignIn, saveSession } from '@/lib/oidc-browser';

const syncError = z.object({ error: z.string() });

/** Syncs the signed-in user to Permit with their ID token, as the server's sign-in code would. */
async function syncUser(idToken: string): Promise<void> {
  const response = await fetch('/api/auth/oidc/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  // Read to the end either way: leaving the page with the body unread aborts the request.
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const reason = syncError.safeParse(body).data?.error ?? `HTTP ${response.status}`;
    throw new Error(`Could not sync you to Permit: ${reason}`);
  }
}

/** The page to go back to, once the sign-in is complete and the user is synced. */
async function finishSignIn(settings: OidcClientSettings): Promise<string> {
  const context = browserContext();
  const { idToken, returnTo } = await completeSignIn(
    settings,
    new URL(window.location.href),
    context,
  );
  await syncUser(idToken);
  saveSession(context, idToken);
  return returnTo;
}

/**
 * The sign-in's one run per page load. The code can be exchanged only once, and React runs a dev
 * build's effects twice.
 */
let finishing: Promise<string> | undefined;

/** Where the OIDC provider sends the browser back after sign-in. */
export function OidcCallback({ settings }: { settings: OidcClientSettings }) {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    finishing ??= finishSignIn(settings);
    finishing.then(
      (returnTo) => window.location.replace(returnTo),
      (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)),
    );
  }, [settings]);

  return error === null ? (
    <p aria-live="polite">Signing you in…</p>
  ) : (
    <div
      role="alert"
      className="rounded-md border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
    >
      <p className="mb-2 font-medium">The sign-in failed.</p>
      <p className="mb-3">{error}</p>
      <Link href="/" className="underline">
        Back to the home page
      </Link>
    </div>
  );
}
