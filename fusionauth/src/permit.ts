import { Permit } from 'permitio';
import { type Action, CARD, ROLES, type Role, roleForEmail, TENANT } from '#src/policy';

type Api = Permit['api'];

/** The parts of the Permit SDK the app uses. Tests replace it. */
export interface PermitClient {
  check: Permit['check'];
  api: {
    users: Pick<Api['users'], 'sync' | 'getAssignedRoles' | 'assignRole' | 'unassignRole'>;
  };
}

/** The SDK client. Its own logging is off: the app and setup report each failure themselves. */
export function createPermit(options: { token: string; pdp: string; apiUrl?: string }): Permit {
  return new Permit({ ...options, log: { level: 'silent' } });
}

/** Permit could not answer or store something. The message says what the app was doing. */
export class PermitError extends Error {
  override name = 'PermitError';
}

/** The error's message, with the status and body of a Permit API error. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const response = (err as { response?: { status?: unknown; data?: unknown } }).response;
  const message = (err.message || err.name).replace(/\s+/g, ' ').trim();
  if (response === undefined) return message;
  const body = response.data === undefined ? '' : ` ${JSON.stringify(response.data).slice(0, 500)}`;
  return `${message} (HTTP ${String(response.status)})${body}`;
}

/** Asks the PDP whether the user may do the action on the card, in the `FusionAuth` tenant. */
export async function mayDo(
  permit: PermitClient,
  userId: string,
  action: Action,
): Promise<boolean> {
  try {
    // Permit check: may this user do the action on the card, in the FusionAuth tenant?
    return await permit.check(userId, action, { type: CARD, tenant: TENANT });
  } catch (err) {
    throw new PermitError(`Permit's PDP did not answer: ${describeError(err)}`, { cause: err });
  }
}

export interface FusionAuthUser {
  id: string;
  email: string;
}

/**
 * Adds a FusionAuth user to Permit, or brings it up to date: the FusionAuth user ID becomes the
 * Permit user key, and the email's domain decides the user's one role in the `FusionAuth` tenant.
 * Safe to run again for the same user. Returns the role.
 */
export async function syncUserToPermit(permit: PermitClient, user: FusionAuthUser): Promise<Role> {
  const role = roleForEmail(user.email);
  const { users } = permit.api;
  try {
    // Permit write: the user, keyed by its FusionAuth ID (api.users.sync).
    await users.sync({ key: user.id, email: user.email });
    // Permit read: the roles the user has in the tenant (api.users.getAssignedRoles).
    const assigned = await users.getAssignedRoles({ user: user.id, tenant: TENANT });
    const current = new Set(assigned.map((a) => a.role));
    if (!current.has(role)) {
      // Permit write: the role its email gives it (api.users.assignRole).
      await users.assignRole({ user: user.id, role, tenant: TENANT });
    }
    for (const other of ROLES.filter((r) => r !== role && current.has(r))) {
      // Permit write: removes a role its email no longer gives it (api.users.unassignRole).
      await users.unassignRole({ user: user.id, role: other, tenant: TENANT });
    }
  } catch (err) {
    throw new PermitError(`Could not sync ${user.email} to Permit: ${describeError(err)}`, {
      cause: err,
    });
  }
  return role;
}
