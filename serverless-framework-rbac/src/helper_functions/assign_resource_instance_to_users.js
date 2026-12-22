import { permit } from '#src/init_permit';

/** The tenant every user, resource instance and role assignment of the example lives in. */
export const TENANT = 'default';

/**
 * Creates or updates the user in Permit, with the attributes the ABAC rules read.
 *
 * @param {{
 *   key: string;
 *   email: string;
 *   attributes: { department: string; classification: string };
 * }} user
 * @returns {Promise<void>}
 */
export async function syncUserWithPermit(user) {
  await permit.api.users.sync(user);
}

/**
 * Gives the user a role on one resource instance, such as `admin` on `Folder:<id>`.
 *
 * @param {string} useremail
 * @param {string} role
 * @param {string} resource_instance
 * @returns {Promise<void>}
 */
export async function assignResourceInstanceRoleToUser(useremail, role, resource_instance) {
  await permit.api.roleAssignments.assign({
    user: useremail,
    role,
    resource_instance,
    tenant: TENANT,
  });
}
