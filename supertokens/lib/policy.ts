import type { ResourceCreate, RoleCreate, TenantCreate } from 'permitio';

/**
 * The policy this example writes to Permit (`pnpm seed` or the Compose `setup` service) and checks
 * in its API routes: one tenant, one `card` resource with two actions, and two roles.
 */

export const TENANT = 'SuperTokens';
export const CARD = 'card';

export const ACTIONS = ['view-personal-info', 'view-gpg-key'] as const;
export type Action = (typeof ACTIONS)[number];

export const ROLES = ['Friend', 'Stranger'] as const;
export type Role = (typeof ROLES)[number];

/** Sign-ups from these email domains get the `Friend` role; everyone else is a `Stranger`. */
export const FRIEND_DOMAINS = ['permit.io', 'supertokens.com'] as const;

/** A made-up key on the card: it stands for data that only some roles may read. */
export const DEMO_GPG_KEY = 'DEMO-ONLY 3A7F 19C2 B04E 8D61 5F2A  C9E3 7B10 4D8F 26A5 E1C7';

export function isAction(value: unknown): value is Action {
  return typeof value === 'string' && (ACTIONS as readonly string[]).includes(value);
}

/** The role a new user gets in the `SuperTokens` tenant, from the domain of their email. */
export function roleForEmail(email: string): Role {
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf('@');
  if (at <= 0) return 'Stranger';
  const domain = normalized.slice(at + 1);
  return (FRIEND_DOMAINS as readonly string[]).includes(domain) ? 'Friend' : 'Stranger';
}

export const tenant: TenantCreate = {
  key: TENANT,
  name: 'SuperTokens',
  description: 'The users who signed up through the SuperTokens example',
};

export const resource: ResourceCreate = {
  key: CARD,
  name: 'Card',
  description: 'The profile card on the demo page',
  actions: {
    'view-personal-info': { name: 'View personal info' },
    'view-gpg-key': { name: 'View GPG key' },
  },
};

export const roles: RoleCreate[] = [
  {
    key: 'Friend',
    name: 'Friend',
    description: 'Signed up with a permit.io or supertokens.com address',
    permissions: ['card:view-personal-info', 'card:view-gpg-key'],
  },
  {
    key: 'Stranger',
    name: 'Stranger',
    description: 'Signed up with any other address',
    permissions: ['card:view-personal-info'],
  },
];
