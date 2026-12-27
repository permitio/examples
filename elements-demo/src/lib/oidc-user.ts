import type { IdTokenClaims } from '@/lib/oidc-server';
import { NEW_USER_ROLE } from '@/lib/oidc';
import { getPermit } from '@/lib/permit';
import { DEFAULT_TENANT } from '@/lib/personas';

export interface SyncedUser {
  /** The Permit user key: the ID token's `sub`, the claim Permit reads the Elements user from. */
  key: string;
  /** The user's roles in the demo tenant after the sync. */
  roles: string[];
}

/** The given and family names, from the claims that hold them, or split from `name`. */
function names({ given_name, family_name, name }: IdTokenClaims) {
  if (given_name !== undefined || family_name !== undefined) {
    return { first_name: given_name, last_name: family_name };
  }
  const [first, ...rest] = (name ?? '').trim().split(/\s+/);
  return { first_name: first || undefined, last_name: rest.join(' ') || undefined };
}

/**
 * Syncs a signed-in user to Permit, as your sign-in code would: creates or updates the user from
 * the ID token's claims, and gives a user with no role in the demo tenant {@link NEW_USER_ROLE}. A
 * user who has a role keeps it, so a role an admin gave in the User Management element stays.
 */
export async function syncOidcUser(claims: IdTokenClaims): Promise<SyncedUser> {
  const permit = getPermit();
  const key = claims.sub;
  const { first_name, last_name } = names(claims);
  await permit.api.users.sync({
    key,
    ...(claims.email === undefined ? {} : { email: claims.email }),
    ...(first_name === undefined ? {} : { first_name }),
    ...(last_name === undefined ? {} : { last_name }),
  });
  const assigned = await permit.api.users.getAssignedRoles({ user: key, tenant: DEFAULT_TENANT });
  if (assigned.length > 0) return { key, roles: assigned.map(({ role }) => role) };
  await permit.api.users.assignRole({ user: key, role: NEW_USER_ROLE, tenant: DEFAULT_TENANT });
  return { key, roles: [NEW_USER_ROLE] };
}
