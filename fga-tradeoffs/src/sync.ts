import type { Permit } from 'permitio';

import { USER } from '#src/checks';
import type { Dataset } from '#src/data';

/** The Permit API calls the sync makes: the part of the Permit SDK it uses. */
export type PermitApi = Pick<
  Permit['api'],
  'users' | 'resourceInstances' | 'relationshipTuples' | 'conditionSetRules'
>;

const TENANT = 'default';
const PAGE_SIZE = 100;

/** The resource types whose instances and relationships the approaches write. */
export const EXAMPLE_TYPES = ['visit', 'diagnosis', 'practitioner', 'bool_mark'];

/** The foreign-key approach's rule. Only that approach has it; clearExampleData removes it. */
export const ALLOWED_VISIT_RULE = {
  user_set: 'user',
  resource_set: 'allowed_visit',
  permission: 'visit:read',
  is_role: true,
} as const;
/** Permit stores a role's user set under this key. */
const ROLE_USER_SET = '__autogen_user';

const typeOf = (ref: string) => ref.split(':', 1)[0] ?? '';

async function allPages<T>(fetchPage: (page: number) => Promise<T[]>): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    const items = await fetchPage(page);
    all.push(...items);
    if (items.length < PAGE_SIZE) return all;
  }
}

/**
 * Removes what the approaches write, so the next one starts from the shared policy alone: the
 * relationships and instances of the example's resource types, and the foreign-key approach's rule.
 * Other resource types in the environment are left alone. Returns the number of deletes.
 */
export async function clearExampleData(api: PermitApi): Promise<number> {
  let writes = 0;
  const tuples = await allPages((page) =>
    api.relationshipTuples.list({ page, perPage: PAGE_SIZE }),
  );
  for (const { subject, relation, object } of tuples) {
    if (!EXAMPLE_TYPES.includes(typeOf(subject)) && !EXAMPLE_TYPES.includes(typeOf(object)))
      continue;
    await api.relationshipTuples.delete({ subject, relation, object });
    writes++;
  }
  for (const resource of EXAMPLE_TYPES) {
    const instances = await allPages((page) =>
      api.resourceInstances.list({ resource, page, perPage: PAGE_SIZE }),
    );
    for (const { key } of instances) {
      await api.resourceInstances.delete(`${resource}:${key}`);
      writes++;
    }
  }
  // The filters are optional in the API, but the SDK's type requires all three. The permission
  // filter is left out: Permit's API matches it against the action key alone (`read`), not the
  // `visit:read` form the SDK documents, so the rule is picked out here instead.
  const filters = { userSetKey: ROLE_USER_SET, resourceSetKey: ALLOWED_VISIT_RULE.resource_set };
  const rules = await api.conditionSetRules.list(
    filters as Parameters<PermitApi['conditionSetRules']['list']>[0],
  );
  if (rules.some((rule) => rule.permission === ALLOWED_VISIT_RULE.permission)) {
    await api.conditionSetRules.delete(ALLOWED_VISIT_RULE);
    writes++;
  }
  return writes;
}

/** Creates the user the checks are made for, with the `user` role. Safe to run again. */
export async function syncUser(api: PermitApi): Promise<number> {
  await api.users.sync({ key: USER, email: 'fga@user.app' });
  await api.users.assignRole({ user: USER, role: 'user', tenant: TENANT });
  return 2;
}

/**
 * The condition-based approaches' data: every diagnosis and practitioner as an instance with its
 * attributes, as the application holds them. Visits are not synced: their checks carry their
 * attributes.
 */
export async function flatSync(api: PermitApi, data: Dataset): Promise<number> {
  await Promise.all([
    ...data.Diagnosis.map((diagnosis) =>
      api.resourceInstances.create({
        resource: 'diagnosis',
        key: diagnosis.id,
        tenant: TENANT,
        attributes: { ...diagnosis },
      }),
    ),
    ...data.Practitioner.map((practitioner) =>
      api.resourceInstances.create({
        resource: 'practitioner',
        key: practitioner.practitioner_id,
        tenant: TENANT,
        attributes: { ...practitioner },
      }),
    ),
  ]);
  return data.Diagnosis.length + data.Practitioner.length;
}

/**
 * The relationship-based approach's data. Every entity becomes an instance, and the transform links
 * the bool_mark:1 node to each one that passes its own condition, so the conditions are evaluated
 * here, at sync time, rather than by the policy.
 */
export async function graphSync(api: PermitApi, data: Dataset): Promise<number> {
  let writes = 0;
  const instance = async (resource: string, key: string, attributes?: object) => {
    await api.resourceInstances.create({
      resource,
      key,
      tenant: TENANT,
      ...(attributes ? { attributes } : {}),
    });
    writes++;
  };
  const tuple = async (subject: string, relation: string, object: string) => {
    await api.relationshipTuples.create({ subject, relation, object, tenant: TENANT });
    writes++;
  };

  await instance('bool_mark', '1');
  await api.users.assignRole({
    user: USER,
    role: 'allowed_user',
    tenant: TENANT,
    resource_instance: 'bool_mark:1',
  });
  writes++;
  for (const diagnosis of data.Diagnosis) {
    await instance('diagnosis', diagnosis.id, { ...diagnosis });
    if (!diagnosis.concealment)
      await tuple('bool_mark:1', 'non_concealed_diagnosis', `diagnosis:${diagnosis.id}`);
  }
  for (const practitioner of data.Practitioner) {
    await instance('practitioner', practitioner.practitioner_id, { ...practitioner });
    if (practitioner.is_advertised)
      await tuple(
        'bool_mark:1',
        'advertised_practitioner',
        `practitioner:${practitioner.practitioner_id}`,
      );
  }
  for (const visit of data.Visit) {
    const ref = `visit:${visit.appointment_id}`;
    await instance('visit', visit.appointment_id, { ...visit });
    await tuple(`practitioner:${visit.practitioner_id}`, 'owner', ref);
    for (const diagnosis of visit.diagnosis) await tuple(`diagnosis:${diagnosis}`, 'part', ref);
    if (!visit.concealed) await tuple('bool_mark:1', 'non_concealed_visit', ref);
  }
  return writes;
}

/** Gives the `user` role read on the allowed_visit set: the foreign-key approach's one rule. */
export async function addAllowedVisitRule(api: PermitApi): Promise<number> {
  await api.conditionSetRules.create(ALLOWED_VISIT_RULE);
  return 1;
}
