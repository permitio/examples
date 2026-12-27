import type { LoginMethod } from '@permitio/permit-js';
import { LOGIN_METHOD_KEYS } from '@/lib/login-methods';
import { OIDC_USER } from '@/lib/oidc';
import { DEFAULT_TENANT, findPersona, isTenant, type TenantKey } from '@/lib/personas';

/** What the visitor picked. It is in the query of the page's address. */
export interface Selection {
  /** A demo user's key, or {@link OIDC_USER}. */
  user: string;
  tenant: TenantKey;
  method: LoginMethod;
  /** Whether the Elements SDK mounts the element, or the page renders its own iframe. */
  embed: 'mount' | 'iframe';
  /** What User Management and Access Request are about: the whole tenant, or its document. */
  scope: 'tenant' | 'document';
}

export const DEFAULT_SELECTION: Selection = {
  user: 'alice@example.com',
  tenant: DEFAULT_TENANT,
  method: 'frontendOnly',
  embed: 'mount',
  scope: 'tenant',
};

/** Reads the query. What it doesn't name, or names wrongly, gets the default. */
export function selectionFrom(query: Pick<URLSearchParams, 'get'>, hasOidc: boolean): Selection {
  const user = query.get('user');
  const tenant = query.get('tenant');
  const method =
    LOGIN_METHOD_KEYS.find((key) => key === query.get('method')) ?? DEFAULT_SELECTION.method;
  const isOidcUser = hasOidc && user === OIDC_USER;
  // Only mount() can hand the token of a private browser login to the element.
  const canUseIframe = method !== 'supportsPrivateBrowser';
  return {
    user: isOidcUser ? OIDC_USER : (findPersona(user)?.key ?? DEFAULT_SELECTION.user),
    tenant: isTenant(tenant) ? tenant : DEFAULT_SELECTION.tenant,
    method,
    embed: canUseIframe && query.get('embed') === 'iframe' ? 'iframe' : 'mount',
    scope: query.get('scope') === 'document' ? 'document' : 'tenant',
  };
}

/** The address of `path` for a selection. The query names what is not the default. */
export function hrefWith(path: string, selection: Partial<Selection>): string {
  const query = new URLSearchParams();
  for (const name of ['user', 'tenant', 'method', 'embed', 'scope'] as const) {
    const picked = selection[name] ?? DEFAULT_SELECTION[name];
    if (picked !== DEFAULT_SELECTION[name]) query.set(name, picked);
  }
  return query.size === 0 ? path : `${path}?${query.toString()}`;
}
