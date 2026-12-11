'use client';

import { useTheme } from 'next-themes';
import { useEffect, useState, type ReactNode } from 'react';
import { Code } from '@/components/Code';
import { Step } from '@/components/Step';
import { elementUrl, type ElementKey } from '@/lib/elements';
import type { ElementsContext } from '@/lib/elements-context';
import {
  fetchUserJwt,
  iframeSnippet,
  loginError,
  loginSnippet,
  loginToElements,
  logoutOfElements,
} from '@/lib/elements-login';
import { viewJwt } from '@/lib/jwt-view';
import { JWT_AUDIENCE, JWT_ISSUER } from '@/lib/jwt-claims';

type Login =
  | { status: 'loading' }
  | { status: 'ready'; token: string }
  | { status: 'signed-out'; token: string }
  | { status: 'failed'; error: string; token?: string };

function JwtDetails({ token }: { token: string }) {
  const jwt = viewJwt(token);
  if (jwt === undefined) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2">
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

function Notice({ tone, children }: { tone: 'warning' | 'error'; children: ReactNode }) {
  const colors =
    tone === 'warning'
      ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200'
      : 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200';
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-md border p-4 text-sm ${colors}`}
    >
      {children}
    </div>
  );
}

/**
 * One Permit Element, in the steps the docs page teaches: the JWKS that verifies the user's JWT,
 * the frontendOnly login, and the element's iframe. The login runs again when the demo user changes
 * or the visitor asks for it.
 */
export function ElementDemo({
  context,
  element,
  title,
  user,
  tenant,
}: {
  context: ElementsContext;
  element: ElementKey;
  title: string;
  user: string;
  tenant: string;
}) {
  const { resolvedTheme } = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [login, setLogin] = useState<{ key: string; state: Login } | null>(null);
  const { envId, apiUrl, embedUrl, kid } = context;
  const loginKey = `${user}#${attempt}`;

  useEffect(() => {
    if (envId === null) return undefined;
    let cancelled = false;
    const settle = (state: Login) => {
      if (!cancelled) setLogin({ key: loginKey, state });
    };
    let token: string | undefined;
    fetchUserJwt(user)
      .then(async (userJwt) => {
        token = userJwt;
        await loginToElements(user, { userJwt, tenant, envId, permitApiUrl: apiUrl });
        return userJwt;
      })
      .then(
        (userJwt) => settle({ status: 'ready', token: userJwt }),
        (error: unknown) =>
          settle({
            status: 'failed',
            error: loginError(error),
            ...(token === undefined ? {} : { token }),
          }),
      );
    return () => {
      cancelled = true;
    };
  }, [user, tenant, envId, apiUrl, loginKey]);

  // The element goes first, so it sends no request once its session has ended.
  const signOut = (token: string) => {
    setLogin({ key: loginKey, state: { status: 'signed-out', token } });
    logoutOfElements().catch((error: unknown) => {
      setLogin({ key: loginKey, state: { status: 'failed', error: loginError(error), token } });
    });
  };

  if (envId === null) {
    return (
      <Notice tone="error">
        The app could not read the environment id from Permit. Check PERMIT_API_KEY and
        PERMIT_API_URL, and the app log.
      </Notice>
    );
  }

  const state: Login = login?.key === loginKey ? login.state : { status: 'loading' };
  const token = state.status === 'loading' ? undefined : state.token;
  const src = elementUrl({
    embedUrl,
    element,
    envId,
    tenant,
    darkMode: resolvedTheme === 'dark',
  });

  return (
    <>
      <Step
        number={1}
        title="Verify the user's JWT with a JWKS"
        description="Permit checks the JWT your frontend sends with the JWKS configured on the environment."
      >
        {kid === null ? (
          <Notice tone="warning">
            There is no signing key yet. Run setup: it creates the key, and publishes its public
            half as this environment&apos;s JWKS.
          </Notice>
        ) : (
          <p className="mb-4 text-sm">
            Setup published the public key <code className="font-mono">{kid}</code> as the
            environment&apos;s JWKS, with the issuer <code className="font-mono">{JWT_ISSUER}</code>{' '}
            and the audience <code className="font-mono">{JWT_AUDIENCE}</code> pinned. The app signs
            each demo user&apos;s JWT with the private key, as your identity provider would.
          </p>
        )}
        {token === undefined ? null : <JwtDetails token={token} />}
      </Step>

      <Step
        number={2}
        title="Log the user in with frontendOnly"
        description="Call permit.elements.login() after your sign-in, before the iframe renders."
      >
        <Code>{loginSnippet({ tenant, envId, permitApiUrl: apiUrl })}</Code>
        <div className="flex flex-wrap items-center gap-3">
          <span aria-live="polite" className="text-sm">
            {state.status === 'loading' && 'Logging in…'}
            {state.status === 'ready' && 'Logged in to Permit Elements.'}
            {state.status === 'signed-out' &&
              'Logged out: permit.elements.logout() ends the session.'}
            {state.status === 'failed' && 'The login failed.'}
          </span>
          {state.status === 'failed' || state.status === 'signed-out' ? (
            <button
              type="button"
              onClick={() => setAttempt((count) => count + 1)}
              className="rounded-md bg-violet-600 px-3 py-1.5 text-sm text-white hover:bg-violet-700"
            >
              Log in again
            </button>
          ) : null}
          {state.status === 'ready' ? (
            <button
              type="button"
              onClick={() => signOut(state.token)}
              className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Log out
            </button>
          ) : null}
        </div>
        {state.status === 'failed' ? (
          <div className="mt-4">
            <Notice tone="error">{state.error}</Notice>
          </div>
        ) : null}
      </Step>

      <Step
        number={3}
        title={`Embed the ${title} element`}
        description="The iframe from the element's Generate Code dialog, with darkMode following the page's theme."
      >
        <Code>{iframeSnippet(src, title)}</Code>
        <div className="h-[600px] overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
          {state.status === 'ready' ? (
            <iframe key={src} src={src} title={title} className="size-full border-0" />
          ) : (
            <p className="flex size-full items-center justify-center text-sm text-zinc-500">
              The element loads once the user is logged in.
            </p>
          )}
        </div>
      </Step>
    </>
  );
}
