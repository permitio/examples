import { PermitError } from '#src/lib/errors';
import permit from '#src/lib/permit';

/**
 * Gives a user a role in a tenant, or, with `resource_instance` (`Ticket:<id>`), a role on one
 * resource instance. An error is thrown, not swallowed: the caller's MongoDB transaction then rolls
 * back, so no company or ticket is left without its roles.
 */
const assignRole = async ({
  user,
  role,
  tenantId,
  resource_instance,
}: {
  user: { id: string };
  role: string;
  tenantId: string;
  resource_instance?: string;
}): Promise<void> => {
  try {
    // Permit write: a role assignment (api.users.assignRole).
    await permit.api.users.assignRole({
      user: user.id,
      role,
      tenant: tenantId,
      ...(resource_instance === undefined ? {} : { resource_instance }),
    });
  } catch (err) {
    const where = resource_instance ?? `tenant ${tenantId}`;
    throw new PermitError(`Could not give user ${user.id} the role ${role} on ${where}`, err);
  }
};

export default assignRole;
