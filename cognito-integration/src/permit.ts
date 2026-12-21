import type { Permit } from 'permitio';
import { ACTIONS, type Action, DEFAULT_ROLE, RESOURCE_KEY, TENANT } from '#src/policy';
import { describeError } from '#src/write-policy';

type Users = Permit['api']['users'];

/** The parts of the Permit SDK the app uses. Tests replace them. */
export interface PermitClient {
  check: Permit['check'];
  bulkCheck: Permit['bulkCheck'];
  api: { users: Pick<Users, 'sync' | 'getAssignedRoles' | 'assignRole'> };
}

/** Permit could not answer. The SDK's multi-line messages are put on one line. */
export class PermitError extends Error {
  override name = 'PermitError';
  constructor(what: string, cause: unknown) {
    super(`${what}: ${describeError(cause).replace(/\s+/g, ' ').trim()}`, { cause });
  }
}

/** Asks the PDP whether the user may take the action on the `hello` resource. */
export async function mayDo(permit: PermitClient, userKey: string, action: Action) {
  try {
    // Permit check: the user, the action, the resource.
    return await permit.check(userKey, action, RESOURCE_KEY);
  } catch (err) {
    throw new PermitError("Permit's PDP did not answer", err);
  }
}

/** Asks the PDP, in one bulk check, which of the actions the user may take. */
export async function allowedActions(
  permit: PermitClient,
  userKey: string,
): Promise<Record<Action, boolean>> {
  let answers: boolean[];
  try {
    // Permit check: one bulk call, a check per action.
    answers = await permit.bulkCheck(
      ACTIONS.map((action) => ({ user: userKey, action, resource: RESOURCE_KEY })),
    );
  } catch (err) {
    throw new PermitError("Permit's PDP did not answer", err);
  }
  if (answers.length !== ACTIONS.length)
    throw new PermitError("Permit's PDP did not answer", `got ${answers.length} answers`);
  return Object.fromEntries(ACTIONS.map((action, i) => [action, answers[i] === true])) as Record<
    Action,
    boolean
  >;
}

export interface SyncedUser {
  key: string;
  email: string | undefined;
  /** Whether Permit had no user with this key before. */
  created: boolean;
  /** The user's roles in the default tenant, after the sync. */
  roles: string[];
}

/**
 * Creates or updates the Cognito user in Permit, keyed by its `sub`. A user with no role in the
 * default tenant gets DEFAULT_ROLE; roles given in Permit's dashboard are kept.
 */
export async function syncUser(
  permit: PermitClient,
  user: { key: string; email: string | undefined },
): Promise<SyncedUser> {
  const users = permit.api.users;
  try {
    // Permit write: the user (api.users.sync), created or updated.
    const { created } = await users.sync(
      user.email === undefined ? { key: user.key } : { key: user.key, email: user.email },
    );
    // Permit read: the user's roles in the default tenant (api.users.getAssignedRoles).
    const assigned = await users.getAssignedRoles({ user: user.key, tenant: TENANT });
    let roles = assigned.map((a) => a.role);
    if (roles.length === 0) {
      // Permit write: the default role (api.users.assignRole).
      await users.assignRole({ user: user.key, role: DEFAULT_ROLE, tenant: TENANT });
      roles = [DEFAULT_ROLE];
    }
    return { key: user.key, email: user.email, created, roles };
  } catch (err) {
    throw new PermitError('Could not sync the user to Permit', err);
  }
}
