/**
 * What the three Edge Functions do, without Deno or the SDKs: each `index.ts` builds the real
 * dependencies (`deps.ts`) and passes the request body here. The unit tests pass fakes.
 *
 * Every function acts for the signed-in user of the request's access token, never for a user ID in
 * the body, so one user cannot sync, assign or check for another.
 */

/** The Permit resource type of a poll, and the tenant every poll and role lives in. */
export const RESOURCE = 'polls';
export const TENANT = 'default';

/** The tenant role every user gets when they sign up. */
export const AUTHENTICATED_ROLE = 'authenticated';
/** The resource role on one poll that its creator gets. */
export const CREATOR_ROLE = 'creator';

/** The actions the app checks on a poll. */
export const OPERATIONS = ['read', 'update', 'delete', 'vote'] as const;
export type Operation = (typeof OPERATIONS)[number];

/** The signed-in user of the request. */
export interface Caller {
  id: string;
  email?: string;
  userName?: string;
}

/** The Permit calls the functions make. `deps.ts` maps them onto the Permit SDK. */
export interface PermitPort {
  check(
    user: string,
    action: string,
    resource: { type: string; key: string; tenant: string; attributes: Record<string, string> },
  ): Promise<boolean>;
  syncUser(user: { key: string; email?: string; first_name?: string }): Promise<void>;
  /** Assigns a role. Resolves when the user has it, also when they had it already. */
  assignRole(assignment: {
    user: string;
    role: string;
    tenant: string;
    resource_instance?: string;
  }): Promise<void>;
  /** Creates a resource instance. Resolves when it exists, also when it existed already. */
  createResourceInstance(instance: {
    resource: string;
    key: string;
    tenant: string;
    attributes: Record<string, string>;
  }): Promise<void>;
}

export interface Deps {
  /** The user of the request's access token, or null without a valid one. */
  caller(): Promise<Caller | null>;
  /** The creator of a poll, read from the database, or null when there is no such poll. */
  pollCreator(pollId: string): Promise<string | null>;
  permit: PermitPort;
}

export interface Result {
  status: number;
  body: Record<string, unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function field(body: unknown, name: string): unknown {
  if (typeof body !== 'object' || body === null) return undefined;
  return (body as Record<string, unknown>)[name];
}

function isOperation(value: unknown): value is Operation {
  return typeof value === 'string' && (OPERATIONS as readonly string[]).includes(value);
}

const UNAUTHENTICATED: Result = { status: 401, body: { error: 'Sign in first.' } };

/**
 * syncUser: adds the signed-in user to Permit (key: the Supabase user ID) and gives them the
 * `authenticated` role in the default tenant. The app calls it after sign-up. Safe to call again.
 */
export async function syncUser(deps: Deps): Promise<Result> {
  const caller = await deps.caller();
  if (caller === null) return UNAUTHENTICATED;
  await deps.permit.syncUser({
    key: caller.id,
    ...(caller.email === undefined ? {} : { email: caller.email }),
    ...(caller.userName === undefined ? {} : { first_name: caller.userName }),
  });
  await deps.permit.assignRole({ user: caller.id, role: AUTHENTICATED_ROLE, tenant: TENANT });
  return { status: 200, body: { message: 'User synced.', success: true } };
}

/**
 * updateCreatorRole: adds a new poll to Permit as a `polls` instance, with its creator in the
 * `createdBy` attribute, and gives the creator the `creator` role on it. Only the poll's creator
 * may call it, so nobody can make themselves the creator of someone else's poll.
 */
export async function updateCreatorRole(body: unknown, deps: Deps): Promise<Result> {
  const pollId = field(body, 'pollId');
  if (typeof pollId !== 'string' || !UUID.test(pollId)) {
    return { status: 400, body: { error: 'pollId must be a poll ID.' } };
  }
  const caller = await deps.caller();
  if (caller === null) return UNAUTHENTICATED;
  const creator = await deps.pollCreator(pollId);
  if (creator === null) return { status: 404, body: { error: 'No such poll.' } };
  if (creator !== caller.id) {
    return { status: 403, body: { error: 'Only the poll creator can do this.' } };
  }
  await deps.permit.createResourceInstance({
    resource: RESOURCE,
    key: pollId,
    tenant: TENANT,
    attributes: { createdBy: creator },
  });
  await deps.permit.assignRole({
    user: caller.id,
    role: CREATOR_ROLE,
    tenant: TENANT,
    resource_instance: `${RESOURCE}:${pollId}`,
  });
  return { status: 200, body: { message: 'Creator role assigned.', success: true } };
}

/**
 * checkPermission: asks the PDP whether the signed-in user may perform `operation` on the poll
 * `key`. The poll's creator comes from the database and goes to the PDP as the `createdBy`
 * attribute, which the `vote` rule compares with the user.
 */
export async function checkPermission(body: unknown, deps: Deps): Promise<Result> {
  const operation = field(body, 'operation');
  const key = field(body, 'key');
  if (!isOperation(operation)) {
    return { status: 400, body: { error: `operation must be one of ${OPERATIONS.join(', ')}.` } };
  }
  if (typeof key !== 'string' || !UUID.test(key)) {
    return { status: 400, body: { error: 'key must be a poll ID.' } };
  }
  const caller = await deps.caller();
  if (caller === null) return UNAUTHENTICATED;
  const creator = await deps.pollCreator(key);
  if (creator === null) return { status: 404, body: { error: 'No such poll.' } };
  const permitted = await deps.permit.check(caller.id, operation, {
    type: RESOURCE,
    key,
    tenant: TENANT,
    attributes: { createdBy: creator },
  });
  return { status: 200, body: { permitted } };
}
