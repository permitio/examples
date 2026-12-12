import { PermitError } from '#src/lib/errors';
import permit from '#src/lib/permit';

/**
 * The user's top-level roles in each of the tenants, as the PDP knows them. The app shows them next
 * to each company and checks for `admin` before adding a member.
 */
const getTenantRoles = async (
  userId: string,
  tenantIds: string[],
): Promise<Map<string, string[]>> => {
  const roles = new Map<string, string[]>(tenantIds.map((id) => [id, []]));
  if (tenantIds.length === 0) return roles;
  let permissions: Awaited<ReturnType<typeof permit.getUserPermissions>>;
  try {
    // Permit check: the user's roles and permissions in the tenants.
    permissions = await permit.getUserPermissions(userId, tenantIds, undefined, ['__tenant']);
  } catch (err) {
    throw new PermitError("Permit's PDP did not answer", err);
  }
  for (const id of tenantIds) roles.set(id, permissions[`__tenant:${id}`]?.roles ?? []);
  return roles;
};

export default getTenantRoles;
