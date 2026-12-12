import { isNotFound, permitCall, type PermitClient } from '#src/permit';
import type { StytchMember, StytchOrganization } from '#src/stytch';

/** What a member sync changed in Permit. */
export interface MemberSync {
  /** Whether Permit had no user with the member's ID before. */
  created: boolean;
  /** The member's roles in its organization's tenant, after the sync. */
  roles: string[];
  assigned: string[];
  unassigned: string[];
  /** The member's Stytch roles that have no Permit role with the same key. */
  skipped: string[];
}

/** Splits Stytch's single `name` field into Permit's first and last name. */
export function splitName(name: string): { first_name?: string; last_name?: string } {
  const [first, ...rest] = name.trim().split(/\s+/);
  if (first === undefined || first === '') return {};
  return rest.length === 0
    ? { first_name: first }
    : { first_name: first, last_name: rest.join(' ') };
}

/**
 * Creates the organization's tenant in Permit, or renames it to match Stytch. The tenant key is the
 * Stytch organization ID.
 */
export async function syncOrganization(
  permit: PermitClient,
  organization: StytchOrganization,
): Promise<'created' | 'updated' | 'unchanged'> {
  const { tenants } = permit.api;
  const key = organization.organization_id;
  const name = organization.organization_name || key;
  // Permit read: the tenant, or a 404 (api.tenants.get).
  const existing = await permitCall(`read tenant ${key}`, async () => {
    try {
      return await tenants.get(key);
    } catch (err) {
      if (isNotFound(err)) return undefined;
      throw err;
    }
  });
  if (existing === undefined) {
    // Permit write: a tenant for the organization (api.tenants.create).
    await permitCall(`create tenant ${key}`, () => tenants.create({ key, name }));
    return 'created';
  }
  if (existing.name === name) return 'unchanged';
  // Permit write: the tenant's new name (api.tenants.update).
  await permitCall(`rename tenant ${key}`, () => tenants.update(key, { name }));
  return 'updated';
}

/**
 * Brings a Stytch member into Permit: its organization's tenant, the user (keyed by member ID), and
 * its roles in that tenant. Each Stytch role with a Permit role of the same key is assigned; Permit
 * roles the member no longer has in Stytch are taken away. Safe to run again.
 */
export async function syncMember(
  permit: PermitClient,
  member: StytchMember,
  organization: StytchOrganization,
): Promise<MemberSync> {
  const { users, roles } = permit.api;
  const user = member.member_id;
  const tenant = organization.organization_id;
  await syncOrganization(permit, organization);

  // Permit write: the user, created or updated (api.users.sync).
  const { created } = await permitCall(`sync user ${user}`, () =>
    users.sync({ key: user, email: member.email_address, ...splitName(member.name) }),
  );

  // Permit read: the environment's roles (api.roles.list).
  const known = new Set((await permitCall('list roles', () => roles.list())).map((r) => r.key));
  const stytchRoles = [...new Set(member.roles.map((r) => r.role_id))];
  const wanted = stytchRoles.filter((r) => known.has(r));
  const skipped = stytchRoles.filter((r) => !known.has(r));

  // Permit read: the user's roles in the tenant (api.users.getAssignedRoles).
  const current = (
    await permitCall(`read the roles of ${user}`, () => users.getAssignedRoles({ user, tenant }))
  ).map((a) => a.role);
  const assigned = wanted.filter((r) => !current.includes(r));
  const unassigned = current.filter((r) => !wanted.includes(r));
  for (const role of assigned) {
    // Permit write: a role the member has in Stytch (api.users.assignRole).
    await permitCall(`assign ${role} to ${user}`, () => users.assignRole({ user, role, tenant }));
  }
  for (const role of unassigned) {
    // Permit write: takes away a role the member no longer has in Stytch (api.users.unassignRole).
    await permitCall(`unassign ${role} from ${user}`, () =>
      users.unassignRole({ user, role, tenant }),
    );
  }
  return { created, roles: wanted, assigned, unassigned, skipped };
}

/** Deletes the member's user from Permit. A user that is not there is already deleted. */
export async function deleteMember(
  permit: PermitClient,
  memberId: string,
): Promise<'deleted' | 'absent'> {
  return permitCall(`delete user ${memberId}`, async () => {
    try {
      // Permit write: deletes the user and its role assignments (api.users.delete).
      await permit.api.users.delete(memberId);
      return 'deleted';
    } catch (err) {
      if (isNotFound(err)) return 'absent';
      throw err;
    }
  });
}

/** Deletes the organization's tenant from Permit, with the role assignments in it. */
export async function deleteOrganization(
  permit: PermitClient,
  organizationId: string,
): Promise<'deleted' | 'absent'> {
  return permitCall(`delete tenant ${organizationId}`, async () => {
    try {
      // Permit write: deletes the tenant (api.tenants.delete).
      await permit.api.tenants.delete(organizationId);
      return 'deleted';
    } catch (err) {
      if (isNotFound(err)) return 'absent';
      throw err;
    }
  });
}
