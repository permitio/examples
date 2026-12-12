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
import { OIDC_USER, type Identity, type OidcClientSettings } from '@/lib/oidc';
import { browserContext, readSession, signInUrl, signOutUrl } from '@/lib/oidc-browser';

type Login =
  | { status: 'loading' }
  | { status: 'needs-sign-in' }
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
 * The user's JWT and Permit user key: a demo user's from the app's stand-in for an identity
 * provider, or (with no demo user) the ID token of the user signed in with OIDC. Null when that
 * user has not signed in.
 */
async function userJwt(demoUser: string | null): Promise<{ token: string; user: string } | null> {
  if (demoUser !== null) return { token: await fetchUserJwt(demoUser), user: demoUser };
  const session = readSession(browserContext());
  return session === null ? null : { token: session.idToken, user: session.user };
}

/** Sends the browser to the provider's sign-in, to come back to this page. */
async function signIn(settings: OidcClientSettings): Promise<void> {
  const returnTo = `${window.location.pathname}${window.location.search}`;
  window.location.assign(await signInUrl(settings, returnTo, browserContext()));
}

function OidcKeysText({ settings }: { settings: OidcClientSettings }) {
  return (
    <p className="mb-4 text-sm">
      Setup added the signing keys of your OIDC provider to the environment&apos;s JWKS, with its
      issuer <code className="font-mono">{settings.issuer}</code> and the app&apos;s client ID{' '}
      <code className="font-mono">{settings.clientId}</code> as the audience pinned. The JWT is the
      ID token the provider issued when you signed in; its <code className="font-mono">sub</code> is
      your Permit user key.
    </p>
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
  identity,
  tenant,
}: {
  context: ElementsContext;
  element: ElementKey;
  title: string;
  identity: Identity;
  tenant: string;
}) {
  const { resolvedTheme } = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [login, setLogin] = useState<{ key: string; state: Login } | null>(null);
  const { envId, apiUrl, embedUrl, kid } = context;
  const demoUser = identity.kind === 'demo' ? identity.user : null;
  const loginKey = `${demoUser ?? OIDC_USER}#${attempt}`;

  useEffect(() => {
    if (envId === null) return undefined;
    let cancelled = false;
    const settle = (state: Login) => {
      if (!cancelled) setLogin({ key: loginKey, state });
    };
    let token: string | undefined;
    userJwt(demoUser)
      .then(async (jwt) => {
        if (jwt === null) return null;
        token = jwt.token;
        await loginToElements(jwt.user, {
          userJwt: jwt.token,
          tenant,
          envId,
          permitApiUrl: apiUrl,
        });
        return jwt.token;
      })
      .then(
        (signedIn) =>
          settle(
            signedIn === null ? { status: 'needs-sign-in' } : { status: 'ready', token: signedIn },
          ),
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
  }, [demoUser, tenant, envId, apiUrl, loginKey]);

  const fail = (error: unknown, token?: string) => {
    const state: Login = { status: 'failed', error: loginError(error) };
    setLogin({ key: loginKey, state: token === undefined ? state : { ...state, token } });
  };

  // The element goes first, so it sends no request once its session has ended. A user signed in
  // with OIDC then signs out of the provider too, which sends the browser back to the home page.
  const signOut = (token: string) => {
    setLogin({ key: loginKey, state: { status: 'signed-out', token } });
    logoutOfElements()
      .then(async () => {
        if (identity.kind === 'demo') return;
        const url = await signOutUrl(identity.settings, browserContext());
        if (url === null) setAttempt((count) => count + 1);
        else window.location.assign(url);
      })
      .catch((error: unknown) => fail(error, token));
  };

  const startSignIn = (settings: OidcClientSettings) => {
    setLogin({ key: loginKey, state: { status: 'loading' } });
    signIn(settings).catch((error: unknown) => fail(error));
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
  const token =
    state.status === 'loading' || state.status === 'needs-sign-in' ? undefined : state.token;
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
        {identity.kind === 'oidc' ? (
          <OidcKeysText settings={identity.settings} />
        ) : kid === null ? (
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
            {state.status === 'needs-sign-in' && 'Sign in with your OIDC provider first.'}
            {state.status === 'ready' && 'Logged in to Permit Elements.'}
            {state.status === 'signed-out' &&
              (identity.kind === 'oidc'
                ? 'Signing out of Permit Elements and your OIDC provider…'
                : 'Logged out: permit.elements.logout() ends the session.')}
            {state.status === 'failed' && 'The login failed.'}
          </span>
          {identity.kind === 'oidc' &&
          (state.status === 'needs-sign-in' || state.status === 'failed') ? (
            <button
              type="button"
              onClick={() => startSignIn(identity.settings)}
              className="rounded-md bg-violet-600 px-3 py-1.5 text-sm text-white hover:bg-violet-700"
            >
              Sign in with OIDC
            </button>
          ) : null}
          {identity.kind === 'demo' &&
          (state.status === 'failed' || state.status === 'signed-out') ? (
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
              {identity.kind === 'oidc' ? 'Sign out' : 'Log out'}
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
