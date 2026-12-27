'use client';

import { useSearchParams } from 'next/navigation';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { signOut } from '@/elements/sign-out';
import type { ElementsContext } from '@/lib/elements-context';
import { LOGIN_METHODS } from '@/lib/login-methods';
import { OIDC_USER } from '@/lib/oidc';
import { browserContext, readSession, signOutUrl } from '@/lib/oidc-browser';
import { selectionFrom, type Selection } from '@/lib/selection';
import { demoUserJwt, startAppSession } from '@/lib/sign-in';

type LoginState =
  | { status: 'loading' | 'needs-sign-in' | 'ready' | 'logging-out' }
  | { status: 'logged-out'; isConfirmed: boolean }
  | { status: 'failed' | 'logout-failed'; error: unknown };

interface Login {
  key: string;
  state: LoginState;
  /** The signed-in user's JWT, for the page to show. */
  jwt: string | undefined;
}

const NEW_LOGIN: Omit<Login, 'key'> = { state: { status: 'loading' }, jwt: undefined };

interface Session extends ElementsContext, Omit<Login, 'key'> {
  selection: Selection;
  logIn: () => void;
  logOut: () => void;
  fail: (error: unknown) => void;
}

const SessionContext = createContext<Session | null>(null);

export function useElementsSession(): Session {
  const session = use(SessionContext);
  if (session === null) throw new Error('useElementsSession needs an ElementsSession around it');
  return session;
}

/**
 * Logs the user in to Permit Elements once for all pages under it, and again when the visitor picks
 * another user, tenant or login method. The new login replaces the session, so it needs no logout.
 * It is in the layout of the element pages, which stays while the visitor goes from one to
 * another.
 */
export function ElementsSession({
  context,
  children,
}: {
  context: ElementsContext;
  children: ReactNode;
}) {
  const { envId, deployment, oidc } = context;
  const selection = selectionFrom(useSearchParams(), oidc !== null);
  const { user, tenant, method } = selection;
  const [attempt, setAttempt] = useState(0);
  const [current, setCurrent] = useState<Login>();
  // A state belongs to one login. Until the next one has its own, the page shows "loading".
  const key = [user, tenant, method, attempt].join(' ');
  const { state, jwt } = current?.key === key ? current : NEW_LOGIN;

  useEffect(() => {
    let isCurrent = true;
    let userJwt: string | undefined;
    const show = (next: LoginState) => {
      if (isCurrent) setCurrent({ key, state: next, jwt: userJwt });
    };
    const run = async () => {
      userJwt =
        user === OIDC_USER ? readSession(browserContext())?.idToken : await demoUserJwt(user);
      show({ status: userJwt === undefined ? 'needs-sign-in' : 'loading' });
      if (userJwt === undefined || !isCurrent) return;
      if (method === 'cookie') await startAppSession(userJwt);
      if (!isCurrent) return;
      await LOGIN_METHODS[method].logIn({ userJwt, tenant, envId, deployment });
      show({ status: 'ready' });
    };
    run().catch((error: unknown) => show({ status: 'failed', error }));
    return () => {
      isCurrent = false;
    };
  }, [key, user, tenant, method, envId, deployment]);

  const logIn = () => setAttempt((count) => count + 1);

  // Not when the visitor has picked something else meanwhile, which starts a login of its own.
  const show = (next: LoginState) =>
    setCurrent((now) => (now?.key === key ? { ...now, state: next } : now));
  const fail = (error: unknown) => show({ status: 'failed', error });

  const logOut = () => {
    const run = async () => {
      const isConfirmed = await signOut(envId, deployment);
      if (user !== OIDC_USER || oidc === null) return show({ status: 'logged-out', isConfirmed });
      // A user of the OIDC provider signs out there too, and comes back to the home page.
      const url = await signOutUrl(oidc, browserContext());
      if (url === null) return logIn();
      return window.location.assign(url);
    };
    show({ status: 'logging-out' });
    run().catch((error: unknown) => show({ status: 'logout-failed', error }));
  };

  return (
    <SessionContext value={{ ...context, selection, state, jwt, logIn, logOut, fail }}>
      {children}
    </SessionContext>
  );
}
