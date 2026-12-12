import { PermitError } from '#src/lib/errors';
import permit from '#src/lib/permit';
import type { UserDocument } from '#src/models/User';

/**
 * Creates or updates the user in Permit, keyed by its MongoDB `_id`, and gives it the `viewer` role
 * in the tenant. The app calls it at sign-up (tenant `default`) and when the user creates a company
 * (that company's tenant).
 */
const syncUserToPermit = async (user: UserDocument, tenantId: string): Promise<void> => {
  const [firstName = user.username, ...rest] = user.username.split(' ');
  try {
    // Permit write: the user (api.users.sync), created or updated.
    await permit.api.users.sync({
      key: user.id,
      email: user.email,
      first_name: firstName,
      last_name: rest.join(' '),
    });
    // Permit write: the `viewer` role in the tenant (api.users.assignRole).
    await permit.api.users.assignRole({ user: user.id, role: 'viewer', tenant: tenantId });
  } catch (err) {
    throw new PermitError(`Could not sync user ${user.id} to Permit`, err);
  }
};

export default syncUserToPermit;
