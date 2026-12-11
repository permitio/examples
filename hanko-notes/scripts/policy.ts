/**
 * The example's Permit policy, as the docs tutorial builds it by hand: a `notes` resource whose
 * actions are the HTTP methods, an `admin` role that may do everything, a `user` role that may read
 * and create, and an "Owned Notes" resource set that lets users change and delete their own notes.
 * `applyPolicy` writes it to the environment of the API key; existing objects are updated, so it is
 * safe to re-run.
 */
import type { Permit, ResourceCreate, RoleCreate } from 'permitio';
import { describePermitError, permitStatus } from '@/lib/permit';
import { DEFAULT_ROLE, NOTES, TENANT } from '@/lib/policy-keys';

// The SDK's package entry does not export these request types.
type ConditionSetCreate = Parameters<Permit['api']['conditionSets']['create']>[0];
type ConditionSetRuleCreate = Parameters<Permit['api']['conditionSetRules']['create']>[0];

export const RESOURCE: ResourceCreate = {
  key: NOTES,
  name: 'Notes',
  actions: { get: {}, post: {}, put: {}, delete: {} },
  attributes: {
    owner: { type: 'string', description: 'The Hanko user ID of the user who wrote the note.' },
  },
};

const ALL_ACTIONS = ['get', 'post', 'put', 'delete'].map((action) => `${NOTES}:${action}`);

export const ROLES: RoleCreate[] = [
  { key: 'admin', name: 'Admin', permissions: ALL_ACTIONS },
  { key: DEFAULT_ROLE, name: 'User', permissions: [`${NOTES}:get`, `${NOTES}:post`] },
];

/** The notes whose `owner` attribute is the key of the user who asks (ABAC). */
export const OWNED_NOTES: ConditionSetCreate = {
  key: 'owned_notes',
  name: 'Owned Notes',
  type: 'resourceset',
  resource_id: NOTES,
  conditions: { allOf: [{ allOf: [{ 'resource.owner': { equals: { ref: 'user.key' } } }] }] },
};

/**
 * Users may change and delete their Owned Notes. A tenant role's user set is the one Permit creates
 * with the role, `__autogen_<role>`.
 */
export const OWNED_NOTES_RULES: ConditionSetRuleCreate[] = ['put', 'delete'].map((action) => ({
  user_set: `__autogen_${DEFAULT_ROLE}`,
  permission: `${NOTES}:${action}`,
  resource_set: 'owned_notes',
}));

export type Log = (line: string) => void;

/**
 * Creates an object, or updates it when Permit answers 409 (it exists). Without `update`, a 409
 * means there is nothing to change. Other errors are rethrown with the label.
 */
export async function upsert(
  label: string,
  log: Log,
  create: () => Promise<unknown>,
  update?: () => Promise<unknown>,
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
  if (update === undefined) {
    log(`  exists  ${label}`);
    return;
  }
  try {
    await update();
    log(`  updated ${label}`);
  } catch (error) {
    throw new Error(`${label}: ${describePermitError(error)}`, { cause: error });
  }
}

/** Writes the policy above to Permit, in dependency order. */
export async function applyPolicy(permit: Permit, log: Log): Promise<void> {
  // Permit write: the tenant every role assignment and check in this example uses.
  await upsert(`tenant ${TENANT}`, log, () =>
    permit.api.tenants.create({ key: TENANT, name: 'Default Tenant' }),
  );
  // Permit write: the notes resource with its actions and the owner attribute.
  await upsert(
    `resource ${RESOURCE.key}`,
    log,
    () => permit.api.resources.create(RESOURCE),
    () =>
      permit.api.resources.update(RESOURCE.key, {
        name: RESOURCE.name,
        actions: RESOURCE.actions,
        ...(RESOURCE.attributes === undefined ? {} : { attributes: RESOURCE.attributes }),
      }),
  );
  for (const role of ROLES) {
    // Permit write: the tenant roles and the notes actions each one grants (RBAC).
    await upsert(
      `role ${role.key}`,
      log,
      () => permit.api.roles.create(role),
      () =>
        permit.api.roles.update(role.key, {
          name: role.name,
          ...(role.permissions === undefined ? {} : { permissions: role.permissions }),
        }),
    );
  }
  // Permit write: the Owned Notes resource set (ABAC).
  await upsert(
    `resource set ${OWNED_NOTES.key}`,
    log,
    () => permit.api.conditionSets.create(OWNED_NOTES),
    () =>
      permit.api.conditionSets.update(OWNED_NOTES.key, {
        name: OWNED_NOTES.name,
        ...(OWNED_NOTES.conditions === undefined ? {} : { conditions: OWNED_NOTES.conditions }),
      }),
  );
  for (const rule of OWNED_NOTES_RULES) {
    // Permit write: lets the user role change and delete the notes in Owned Notes.
    await upsert(`rule ${rule.user_set} ${rule.permission} on ${rule.resource_set}`, log, () =>
      permit.api.conditionSetRules.create(rule),
    );
  }
}
