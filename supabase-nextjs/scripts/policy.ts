/**
 * The example's Permit policy, as data, and `applyPolicy`, which writes it to the environment of
 * the API key. Existing objects are brought back to this definition, so it is safe to re-run.
 *
 * - `polls` resource: the actions the app checks, a `createdBy` attribute, and the `creator` resource
 *   role (ReBAC), which may read, update and delete the one poll it is assigned on.
 * - `authenticated` tenant role: every user who signs up gets it. It may read and create polls.
 * - `polls_by_others` resource set (ABAC): the polls whose `createdBy` is not the user in the check.
 *   `authenticated` may vote on those, so nobody can vote on their own poll.
 */
import type {
  ConditionSetCreate,
  ConditionSetRuleCreate,
  Permit,
  ResourceCreate,
  RoleCreate,
} from 'permitio';
import { AUTHENTICATED_ROLE, CREATOR_ROLE, OPERATIONS, RESOURCE } from '#functions/handlers';

/** What the `creator` role may do on the one poll it is assigned on. */
export const CREATOR_PERMISSIONS = ['read', 'update', 'delete'];

export const POLLS_RESOURCE: ResourceCreate = {
  key: RESOURCE,
  name: 'Polls',
  description: 'A poll in the app. Each poll is an instance, keyed by its ID in Supabase.',
  actions: Object.fromEntries([...OPERATIONS, 'create'].map((action) => [action, {}])),
  attributes: {
    createdBy: { type: 'string', description: 'The Supabase user ID of the poll creator' },
  },
  roles: {
    [CREATOR_ROLE]: {
      name: 'Creator',
      description: 'Created this poll',
      permissions: CREATOR_PERMISSIONS,
    },
  },
};

export const AUTHENTICATED: RoleCreate = {
  key: AUTHENTICATED_ROLE,
  name: 'Authenticated',
  description: 'Every signed-up user',
  permissions: [`${RESOURCE}:read`, `${RESOURCE}:create`],
};

export const POLLS_BY_OTHERS: ConditionSetCreate = {
  key: 'polls_by_others',
  name: 'Polls by others',
  description: 'Polls that the user in the check did not create',
  type: 'resourceset',
  resource_id: RESOURCE,
  conditions: {
    allOf: [{ allOf: [{ 'resource.createdBy': { 'not-equals': { ref: 'user.key' } } }] }],
  },
};

export const VOTE_RULE: ConditionSetRuleCreate = {
  user_set: AUTHENTICATED_ROLE,
  is_role: true,
  permission: `${RESOURCE}:vote`,
  resource_set: 'polls_by_others',
};

export type Log = (line: string) => void;

/** The HTTP status of a failed Permit API call, or undefined for other errors. */
export function permitStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined;
  const status = (error as { response?: { status?: unknown } }).response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Permit's explanation of a failed API call, falling back to the error's own message. */
export function describePermitError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const data = (error as { response?: { data?: unknown } }).response?.data;
    if (typeof data === 'object' && data !== null && 'message' in data) {
      return String(data.message);
    }
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Creates an object, or updates it when Permit answers 409 (it exists). Other errors are rethrown
 * with the label.
 */
export async function upsert(
  label: string,
  log: Log,
  create: () => Promise<unknown>,
  update: () => Promise<unknown>,
): Promise<void> {
  try {
    await create();
    log(`  created ${label}`);
    return;
  } catch (error) {
    if (permitStatus(error) !== 409) {
      throw new Error(`${label}: ${describePermitError(error)}`, { cause: error });
    }
  }
  try {
    await update();
    log(`  updated ${label}`);
  } catch (error) {
    throw new Error(`${label}: ${describePermitError(error)}`, { cause: error });
  }
}

/** Writes the resource, then the role, the resource set and the rule that refer to it. */
export async function applyPolicy(permit: Permit, log: Log): Promise<void> {
  const { key: resourceKey, ...resourceUpdate } = POLLS_RESOURCE;
  // Permit write: the resource with its actions, attribute and resource role (api.resources).
  await upsert(
    `resource ${resourceKey}`,
    log,
    () => permit.api.resources.create(POLLS_RESOURCE),
    () => permit.api.resources.update(resourceKey, resourceUpdate),
  );

  const { key: roleKey, ...roleUpdate } = AUTHENTICATED;
  // Permit write: the tenant role and its permissions, set to exactly this list (api.roles).
  await upsert(
    `role ${roleKey}`,
    log,
    () => permit.api.roles.create(AUTHENTICATED),
    () => permit.api.roles.update(roleKey, roleUpdate),
  );

  const { key: setKey, name, description, conditions } = POLLS_BY_OTHERS;
  // Permit write: the resource set and its condition (api.conditionSets).
  await upsert(
    `resource set ${setKey}`,
    log,
    () => permit.api.conditionSets.create(POLLS_BY_OTHERS),
    () =>
      permit.api.conditionSets.update(setKey, {
        name,
        ...(description === undefined ? {} : { description }),
        ...(conditions === undefined ? {} : { conditions }),
      }),
  );

  const rule = `${VOTE_RULE.user_set} may ${VOTE_RULE.permission} on ${VOTE_RULE.resource_set}`;
  try {
    // Permit write: the grant of vote on the resource set to the role (api.conditionSetRules).
    await permit.api.conditionSetRules.create(VOTE_RULE);
    log(`  granted ${rule}`);
  } catch (error) {
    if (permitStatus(error) !== 409) {
      throw new Error(`${rule}: ${describePermitError(error)}`, { cause: error });
    }
    log(`  already granted ${rule}`);
  }
}
