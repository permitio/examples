import { PermitCallError, permitCall, type PermitClient } from '#src/permit';
import { ACTIONS, type Action, RESOURCE_KEY } from '#src/policy';

/** A synced member in one tenant, with what Permit's PDP lets it do there. */
export interface MemberRow {
  user: string;
  email: string;
  name: string;
  tenant: string;
  tenantName: string;
  roles: string[];
  decisions: Record<Action, boolean>;
}

/** Up to 100 users and tenants: enough for a demo. A bigger project would page through them. */
const PAGE = { page: 1, perPage: 100 } as const;

/**
 * Reads the users and tenants back from Permit, and asks the PDP, in one bulk check, which of the
 * document actions each user may take in each of its tenants.
 */
export async function memberRows(permit: PermitClient): Promise<MemberRow[]> {
  const { users, tenants } = permit.api;
  // Permit reads: the users with their tenants and roles, and the tenants' names.
  // Permit read: the users with their tenants and roles, and the tenants' names.
  const [userPage, tenantList] = await Promise.all([
    permitCall('list users', () => users.list(PAGE)),
    permitCall('list tenants', () => tenants.list(PAGE)),
  ]);
  const tenantNames = new Map(tenantList.map((t) => [t.key, t.name]));

  const rows = userPage.data.flatMap((user) =>
    (user.associated_tenants ?? []).map((t) => ({
      user: user.key,
      email: user.email ?? '',
      name: [user.first_name, user.last_name].filter(Boolean).join(' '),
      tenant: t.tenant,
      tenantName: tenantNames.get(t.tenant) ?? t.tenant,
      roles: [...t.roles].sort(),
    })),
  );
  rows.sort((a, b) => a.tenantName.localeCompare(b.tenantName) || a.email.localeCompare(b.email));
  if (rows.length === 0) return [];

  const checks = rows.flatMap((row) =>
    ACTIONS.map((action) => ({
      user: row.user,
      action,
      resource: { type: RESOURCE_KEY, tenant: row.tenant },
    })),
  );
  // Permit check: one bulk call, a check per member, tenant and action.
  const answers = await permitCall("ask Permit's PDP", () => permit.bulkCheck(checks));
  if (answers.length !== checks.length)
    throw new PermitCallError(`The PDP sent ${answers.length} answers to ${checks.length} checks`);
  return rows.map((row, r) => ({
    ...row,
    decisions: Object.fromEntries(
      ACTIONS.map((action, a) => [action, answers[r * ACTIONS.length + a] === true]),
    ) as Record<Action, boolean>,
  }));
}
