import { permit } from '#lib/permit';
import { roleForEmail, TENANT, type Role } from '#lib/policy';

/**
 * Adds a new SuperTokens user to Permit: the SuperTokens user ID becomes the Permit user key, and
 * the email's domain decides the role in the `SuperTokens` tenant. Returns that role.
 */
export async function registerUserInPermit(userId: string, email: string): Promise<Role> {
  const role = roleForEmail(email);
  // Permit write: the user, keyed by its SuperTokens ID, then its role in the tenant.
  await permit().api.users.sync({ key: userId, email });
  await permit().api.users.assignRole({ user: userId, role, tenant: TENANT });
  return role;
}
