import type { ReactNode } from 'react';
import { NEW_USER_ROLE, OIDC_USER, type OidcClientSettings } from '@/lib/oidc';
import { PERSONAS } from '@/lib/personas';

function Choice({
  href,
  selected,
  children,
}: {
  href: string;
  selected: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      aria-current={selected ? 'true' : undefined}
      className={
        selected
          ? 'rounded-lg border-2 border-violet-600 p-3'
          : 'rounded-lg border-2 border-zinc-200 p-3 hover:border-violet-300 dark:border-zinc-800'
      }
    >
      {children}
    </a>
  );
}

/**
 * Which user the page signs in to the Elements as: a demo user, or, when OIDC sign-in is
 * configured, the visitor's own account at the provider. A plain link loads a new page, where no
 * Elements session exists yet, so the new user logs in without waiting for permit-js to end the
 * previous user's session (see `loginToElements`).
 */
export function PersonaPicker({
  href,
  current,
  oidc,
}: {
  href: string;
  current: string;
  oidc: OidcClientSettings | null;
}) {
  const link = (user: string) => `${href}?${new URLSearchParams({ user }).toString()}`;
  return (
    <div className="mb-6">
      <p className="mb-2 text-sm font-medium">Signed in as</p>
      <div
        className={`grid gap-2 ${oidc === null ? 'sm:grid-cols-3' : 'sm:grid-cols-2 lg:grid-cols-4'}`}
      >
        {PERSONAS.map((persona) => (
          <Choice key={persona.key} href={link(persona.key)} selected={persona.key === current}>
            <span className="block font-medium">
              {persona.firstName} {persona.lastName}{' '}
              <span className="text-xs text-zinc-500">({persona.role})</span>
            </span>
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">
              {persona.summary}
            </span>
          </Choice>
        ))}
        {oidc === null ? null : (
          <Choice href={link(OIDC_USER)} selected={current === OIDC_USER}>
            <span className="block font-medium">
              Your account <span className="text-xs text-zinc-500">(OIDC)</span>
            </span>
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">
              Sign in at {new URL(oidc.issuer).host}. A new user gets the {NEW_USER_ROLE} role
            </span>
          </Choice>
        )}
      </div>
    </div>
  );
}
