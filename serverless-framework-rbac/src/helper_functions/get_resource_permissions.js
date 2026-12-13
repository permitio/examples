import { permit } from '#src/init_permit';

/** The actions of the Document and Folder resources (scripts/policy.js). */
export const PermissionType = /** @type {const} */ ({
  READ: 'read',
  CREATE: 'create',
  DELETE: 'delete',
});

/**
 * @typedef {object} ResourcePermission
 * @property {string} user the user's key in Permit: their email
 * @property {string} resource_instance `<resource>:<key>`, such as `Document:3f2a…`
 * @property {string} permission an action, such as `read`
 */

/**
 * Asks the PDP whether the user may take the action on the resource instance. A PDP that can't be
 * reached throws, so the caller answers with an error rather than a misleading 403.
 *
 * @param {ResourcePermission} resourcePermission
 * @returns {Promise<boolean>}
 */
export async function getResourcePermissions({ user, resource_instance, permission }) {
  return permit.check(user, permission, resource_instance);
}
