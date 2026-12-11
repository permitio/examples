import type { ResourceCreate, RoleCreate, TenantCreate } from 'permitio';

/**
 * The policy this example writes to Permit (`pnpm setup-policy` or the Compose `setup` service) and
 * checks in its routes: one tenant, one `card` resource with two actions, and two roles.
 */

export const TENANT = 'FusionAuth';
export const CARD = 'card';

export const ACTIONS = ['view-personal-info', 'view-gpg-key'] as const;
export type Action = (typeof ACTIONS)[number];

export const ROLES = ['friend', 'stranger'] as const;
export type Role = (typeof ROLES)[number];

/** Users with an address at these domains get the `friend` role; everyone else is a `stranger`. */
export const FRIEND_DOMAINS = ['fusionauth.io', 'permit.io'] as const;

/** A made-up key on the card: it stands for data that only some roles may read. */
export const DEMO_GPG_KEY = 'DEMO-ONLY 7C2E 4B91 0FA3 D856 21E7  9B04 C3A8 5E6F 1D20 B947';

export function isAction(value: unknown): value is Action {
  return typeof value === 'string' && (ACTIONS as readonly string[]).includes(value);
}

/** The role a user gets in the `FusionAuth` tenant, from the domain of their email address. */
export function roleForEmail(email: string): Role {
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf('@');
  if (at <= 0) return 'stranger';
  const domain = normalized.slice(at + 1);
  return (FRIEND_DOMAINS as readonly string[]).includes(domain) ? 'friend' : 'stranger';
}

export const tenant = {
  key: TENANT,
  name: 'FusionAuth',
  description: 'The users who sign up or sign in through FusionAuth',
} as const satisfies TenantCreate;

export const resource = {
  key: CARD,
  name: 'Card',
  description: 'The profile card on the demo page',
  actions: {
    'view-personal-info': { name: 'View personal info' },
    'view-gpg-key': { name: 'View GPG key' },
  },
} as const satisfies ResourceCreate & { actions: Record<Action, object> };

export const roles = [
  {
    key: 'friend',
    name: 'Friend',
    description: 'Has a fusionauth.io or permit.io address',
    permissions: ['card:view-personal-info', 'card:view-gpg-key'],
  },
  {
    key: 'stranger',
    name: 'Stranger',
    description: 'Has any other address',
    permissions: ['card:view-personal-info'],
  },
] as const satisfies readonly (RoleCreate & { key: Role })[];
