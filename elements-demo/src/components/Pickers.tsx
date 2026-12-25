'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Choice } from '@/components/Choice';
import { useElementsSession } from '@/components/ElementsSession';
import { LOGIN_METHOD_KEYS, LOGIN_METHODS } from '@/lib/login-methods';
import { NEW_USER_ROLE, OIDC_USER } from '@/lib/oidc';
import { mayOpenTenant, PERSONAS, TENANTS } from '@/lib/personas';
import { hrefWith, type Selection } from '@/lib/selection';

export function Picker({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mb-6">
      <p className="mb-2 text-sm font-medium">{label}</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </div>
  );
}

/** The selection, and the address of this page with one part of it changed. */
function useSelection() {
  const path = usePathname();
  const { selection, oidc } = useElementsSession();
  const hrefOf = (change: Partial<Selection>) => hrefWith(path, { ...selection, ...change });
  return { selection, oidc, hrefOf };
}

/** A demo user or, when OIDC sign-in is configured, the visitor's own account at the provider. */
export function UserPicker() {
  const { selection, oidc, hrefOf } = useSelection();
  const { user, tenant } = selection;
  return (
    <Picker label="Signed in as">
      {PERSONAS.map(({ key, firstName, lastName, roles, summary, isInvited }) => (
        <Choice
          key={key}
          href={hrefOf({ user: key })}
          selected={key === user}
          title={`${firstName} ${lastName}`}
          note={isInvited ? 'invited' : (roles[tenant] ?? 'not in this tenant')}
        >
          {summary}
        </Choice>
      ))}
      {oidc === null ? null : (
        <Choice
          href={hrefOf({ user: OIDC_USER })}
          selected={user === OIDC_USER}
          title="Your account"
          note="OIDC"
        >
          Sign in at {new URL(oidc.issuer).host}. A new user gets the {NEW_USER_ROLE} role
        </Choice>
      )}
    </Picker>
  );
}

export function TenantPicker() {
  const { selection, hrefOf } = useSelection();
  const { user, tenant } = selection;
  return (
    <Picker label="Tenant">
      {TENANTS.map(({ key, name }) => (
        <Choice key={key} href={hrefOf({ tenant: key })} selected={key === tenant} title={name}>
          {mayOpenTenant(user, key)
            ? 'The user belongs to this tenant'
            : 'Not a tenant of this user: the login is refused'}
        </Choice>
      ))}
    </Picker>
  );
}

export function LoginMethodPicker() {
  const { selection, hrefOf } = useSelection();
  return (
    <Picker label="Login method">
      {LOGIN_METHOD_KEYS.map((method) => (
        <Choice
          key={method}
          href={hrefOf({ method })}
          selected={method === selection.method}
          title={LOGIN_METHODS[method].title}
        >
          {LOGIN_METHODS[method].summary}
        </Choice>
      ))}
    </Picker>
  );
}

export function EmbedPicker() {
  const { selection, hrefOf } = useSelection();
  const { method, embed } = selection;
  if (method === 'supportsPrivateBrowser') return null;
  return (
    <Picker label="Show it with">
      <Choice href={hrefOf({ embed: 'mount' })} selected={embed === 'mount'} title="mount()">
        permit-js adds the iframe to your container
      </Choice>
      <Choice href={hrefOf({ embed: 'iframe' })} selected={embed === 'iframe'} title="elementUrl()">
        You render the iframe, and permit-js gives its address
      </Choice>
    </Picker>
  );
}
