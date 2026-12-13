// Writes the example's policy (scripts/policy.js) to the Permit environment PERMIT_SDK_TOKEN
// belongs to: the Document and Folder resources and roles, the user attributes, the Document →
// Folder `parent` relation and its role derivations, and the ABAC user sets, resource set and
// rules. What already exists is brought back to this definition, so it is safe to run again.
//
//   node scripts/setup-permit-policies.js
//
// With PERMIT_PDP_URL set, it then waits until that PDP answers by the new policy.
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Permit } from 'permitio';
import { requireEnv } from '#src/lib/config';
import {
  abacRules,
  departmentalHierarchy,
  parentRelation,
  resourceConfig,
  roleDerivations,
  userAttributes,
  userSets,
} from '#scripts/policy';

/** @typedef {import('permitio').Permit['api']} Api */

/**
 * The parts of the Permit API client the setup uses. The tests pass a fake.
 *
 * @typedef {object} PolicyApi
 * @property {Pick<Api['resources'], 'list' | 'create' | 'update'>} resources
 * @property {Pick<Api['resourceAttributes'], 'list' | 'create' | 'update'>} resourceAttributes
 * @property {Pick<Api['resourceRelations'], 'list' | 'create'>} resourceRelations
 * @property {Pick<Api['resourceRoles'], 'update'>} resourceRoles
 * @property {Pick<Api['conditionSets'], 'list' | 'create' | 'update'>} conditionSets
 * @property {Pick<Api['conditionSetRules'], 'list' | 'create'>} conditionSetRules
 */

/** Permit's built-in resource that holds the user attributes. */
const USER_RESOURCE = '__user';

/**
 * The error's message, with the status and body of a Permit API error.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function describeError(error) {
  if (!(error instanceof Error)) return String(error);
  const { response } = /** @type {{ response?: { status?: unknown; data?: unknown } }} */ (error);
  if (response === undefined) return error.message;
  const body = response.data === undefined ? '' : ` ${JSON.stringify(response.data).slice(0, 500)}`;
  return `${error.message} (HTTP ${String(response.status)})${body}`;
}

/**
 * Runs one API call, labelling any error with what was being written.
 *
 * @template T
 * @param {string} label
 * @param {() => Promise<T>} run
 * @returns {Promise<T>}
 */
async function step(label, run) {
  try {
    return await run();
  } catch (error) {
    throw new Error(`${label}: ${describeError(error)}`, { cause: error });
  }
}

/**
 * Writes the policy. It reads each list before writing, rather than relying on a 409 from a create,
 * because the SDK logs every failed call as an error.
 *
 * @param {PolicyApi} api
 * @param {(line: string) => void} log
 * @returns {Promise<void>}
 */
export async function setupPermitPolicies(api, log) {
  const resources = await step('list resources', () => api.resources.list());
  for (const { key, ...fields } of Object.values(resourceConfig)) {
    if (resources.some((resource) => resource.key === key)) {
      await step(`update resource ${key}`, () => api.resources.update(key, fields));
      log(`updated resource ${key}`);
    } else {
      await step(`create resource ${key}`, () => api.resources.create({ key, ...fields }));
      log(`created resource ${key}`);
    }
  }

  const attributes = await step('list user attributes', () =>
    api.resourceAttributes.list({ resourceKey: USER_RESOURCE }),
  );
  for (const [key, fields] of Object.entries(userAttributes)) {
    if (attributes.some((attribute) => attribute.key === key)) {
      await step(`update user attribute ${key}`, () =>
        api.resourceAttributes.update(USER_RESOURCE, key, fields),
      );
      log(`updated user attribute ${key}`);
    } else {
      await step(`create user attribute ${key}`, () =>
        api.resourceAttributes.create(USER_RESOURCE, { key, ...fields }),
      );
      log(`created user attribute ${key}`);
    }
  }

  const { resource, ...relation } = parentRelation;
  const listed = await step('list relations', () =>
    api.resourceRelations.list({ resourceKey: resource }),
  );
  // The SDK's type says an array, but permitio 2.7.7 returns the API's page: `{ data: [...] }`.
  const page = /** @type {unknown} */ (listed);
  const relations = Array.isArray(page)
    ? /** @type {{ key: string }[]} */ (page)
    : /** @type {{ data: { key: string }[] }} */ (page).data;
  if (relations.some((existing) => existing.key === relation.key)) {
    log(`kept relation ${resource} → ${relation.subject_resource} (${relation.key})`);
  } else {
    await step(`create relation ${relation.key}`, () =>
      api.resourceRelations.create(resource, relation),
    );
    log(`created relation ${resource} → ${relation.subject_resource} (${relation.key})`);
  }

  for (const { documentRole, folderRole } of roleDerivations) {
    await step(`derive Document:${documentRole}`, () =>
      api.resourceRoles.update('Document', documentRole, {
        granted_to: {
          users_with_role: [
            { role: folderRole, on_resource: 'Folder', linked_by_relation: relation.key },
          ],
        },
      }),
    );
    log(`derived Document:${documentRole} from Folder:${folderRole}`);
  }

  const sets = await step('list condition sets', () => api.conditionSets.list());
  for (const set of [...userSets, departmentalHierarchy]) {
    const { key, resource_id: _resource, type: _type, ...fields } = set;
    if (sets.some((existing) => existing.key === key)) {
      await step(`update condition set ${key}`, () => api.conditionSets.update(key, fields));
      log(`updated ${set.type} ${key}`);
    } else {
      await step(`create condition set ${key}`, () => api.conditionSets.create(set));
      log(`created ${set.type} ${key}`);
    }
  }

  // The API's user_set, permission and resource_set filters match nothing when given keys, so the
  // rules are listed once and matched here. The SDK requires the filter fields; undefined omits
  // them.
  const noFilter = /** @type {Parameters<Api['conditionSetRules']['list']>[0]} */ ({});
  const rules = await step('list rules', () => api.conditionSetRules.list(noFilter));
  for (const rule of abacRules) {
    const label = `${rule.user_set} may ${rule.permission} on ${rule.resource_set}`;
    const exists = rules.some(
      (existing) =>
        existing.user_set === rule.user_set &&
        existing.permission === rule.permission &&
        existing.resource_set === rule.resource_set,
    );
    if (exists) {
      log(`kept rule ${label}`);
    } else {
      await step(`create rule ${label}`, () => api.conditionSetRules.create(rule));
      log(`created rule ${label}`);
    }
  }
}

/**
 * Waits until the PDP lets a QA admin create a QA document: the last thing the setup writes is the
 * ABAC rules, so the PDP has then applied the whole policy. The probe user's attributes come with
 * the check, so nothing is stored for it.
 *
 * @param {Pick<Permit, 'check'>} pdp
 * @param {{ attempts?: number; delayMs?: number }} [options]
 * @returns {Promise<void>}
 */
export async function waitForPdp(pdp, { attempts = 60, delayMs = 2000 } = {}) {
  const user = { key: 'setup-probe', attributes: { department: 'QA', classification: 'Admin' } };
  const resource = { type: 'Document', tenant: 'default', attributes: { department: 'QA' } };
  /** @type {unknown} */
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      if (await pdp.check(user, 'create', resource)) return;
      lastError = undefined;
    } catch (error) {
      lastError = error;
    }
    await sleep(delayMs);
  }
  const reason = lastError === undefined ? 'it still denies' : describeError(lastError);
  throw new Error(`The PDP hasn't applied the policy after ${attempts} tries: ${reason}`);
}

if (import.meta.main) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const pdpUrl = process.env['PERMIT_PDP_URL'];
  const permit = new Permit({
    token: requireEnv('PERMIT_SDK_TOKEN'),
    apiUrl: process.env['PERMIT_API_URL'] || 'https://api.permit.io',
    ...(pdpUrl ? { pdp: pdpUrl } : {}),
  });
  console.log('Starting Permit policy setup...');
  await setupPermitPolicies(permit.api, (line) => console.log(line));
  if (pdpUrl) {
    console.log(`waiting for the PDP at ${pdpUrl} to apply the policy...`);
    await waitForPdp(permit);
    console.log('the PDP applies the policy');
  }
  console.log('Permit policy setup done');
}
