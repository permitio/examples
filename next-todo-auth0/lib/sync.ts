import type { User } from '@auth0/nextjs-auth0/types';
import type { Permit } from 'permitio';
import { ROLES_CLAIM, TENANT } from '@/lib/config';
import { permitStatus } from '@/lib/permit';

/** The role keys in the user's roles claim. Anything that is not a list of strings counts as none. */
export function rolesOf(user: User): string[] {
  const claim = user[ROLES_CLAIM];
  if (!Array.isArray(claim)) return [];
  return claim.filter((role): role is string => typeof role === 'string');
}

/**
 * Syncs an Auth0 user to Permit on their first login: creates the user with the Auth0 user ID as
 * its key, then assigns each role in the roles claim in the default tenant. A user who already
 * exists in Permit is left as it is, so role changes made in Permit after the first login stay.
 *
 * @returns `exists` when the user was already in Permit, otherwise the roles assigned.
 */
export async function syncUserToPermit(
  permit: Permit,
  user: User,
): Promise<{ status: 'exists' } | { status: 'created'; roles: string[] }> {
  try {
    // Permit read: a user who exists answers 200; a new one answers 404.
    await permit.api.users.get(user.sub);
    return { status: 'exists' };
  } catch (error) {
    if (permitStatus(error) !== 404) throw error;
  }

  // Permit write: create the user with the Auth0 user ID as its key, the key permit.check uses.
  await permit.api.users.sync({
    key: user.sub,
    ...(user.email === undefined ? {} : { email: user.email }),
    ...(user.name === undefined ? {} : { first_name: user.name }),
  });

  const roles = rolesOf(user);
  for (const role of roles) {
    // Permit write: role keys are case-sensitive, so they must match the Auth0 role names.
    await permit.api.users.assignRole({ user: user.sub, role, tenant: TENANT });
  }
  return { status: 'created', roles };
}
