import type { IResource } from 'permitio';
import { PermitError } from '#src/lib/errors';
import permit from '#src/lib/permit';

/**
 * Asks the PDP whether the user may take the action on the resource: a resource type in a tenant
 * (`{ type: 'Ticket', tenant }`, for creating), or one instance (`{ type, key, tenant }`), which
 * also counts the user's instance roles on it.
 */
const checkUserPermission = async ({
  user,
  action,
  resource,
}: {
  user: string;
  action: string;
  resource: IResource;
}): Promise<boolean> => {
  try {
    // Permit check: the user, the action, the resource (with its tenant).
    return await permit.check(user, action, resource);
  } catch (err) {
    throw new PermitError("Permit's PDP did not answer", err);
  }
};

export default checkUserPermission;
