'use client';

import Alert from '@mui/material/Alert';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/** The JSON error body of the app's API routes. */
interface ApiError {
  message?: string;
}

/**
 * Hanko's sign-in and sign-up element. When the flow completes, the user is synced to Permit (POST
 * /api/permit) and sent to their notes.
 */
export function HankoAuth({ hankoApi }: { hankoApi: string }) {
  const router = useRouter();
  const [error, setError] = useState('');

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let cancelled = false;
    // The elements touch `window` when they load, so they are imported in the browser only.
    void import('@teamhanko/hanko-elements')
      .then(({ register }) => register(hankoApi))
      .then(({ hanko }) => {
        if (cancelled) return;
        cleanup = hanko.onSessionCreated(async () => {
          const response = await fetch('/api/permit', { method: 'POST' });
          if (!response.ok) {
            const body = (await response.json().catch(() => ({}))) as ApiError;
            setError(body.message ?? `Syncing you to Permit failed (${response.status}).`);
            return;
          }
          router.replace('/notes');
          router.refresh();
        });
      })
      .catch((reason: unknown) => {
        setError(`Could not load Hanko: ${String(reason)}`);
      });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [hankoApi, router]);

  return (
    <>
      {error === '' ? null : (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      <hanko-auth />
    </>
  );
}
