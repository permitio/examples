import { type Permit, PermitApiError } from 'permitio';
import { describeError } from '#src/permit';
import { CARD, resource, roles, TENANT, tenant } from '#src/policy';

type Api = Permit['api'];

/** The parts of the Permit SDK's API client the setup uses. Tests replace it. */
export interface PolicyApi {
  tenants: Pick<Api['tenants'], 'create' | 'update'>;
  resources: Pick<Api['resources'], 'create' | 'update'>;
  roles: Pick<Api['roles'], 'create' | 'update'>;
}

export type Log = (line: string) => void;

function isConflict(err: unknown): boolean {
  return err instanceof PermitApiError && err.response?.status === 409;
}

/** Creates the object; when Permit answers 409 because it exists, updates it to match instead. */
async function createOrUpdate(
  label: string,
  create: () => Promise<unknown>,
  update: () => Promise<unknown>,
  log: Log,
): Promise<void> {
  try {
    await create();
    log(`created ${label}`);
    return;
  } catch (err) {
    if (!isConflict(err)) throw new Error(`create ${label}: ${describeError(err)}`, { cause: err });
  }
  try {
    await update();
  } catch (err) {
    throw new Error(`update ${label}: ${describeError(err)}`, { cause: err });
  }
  log(`updated ${label}`);
}

/**
 * Writes the policy in `src/policy.ts` to the Permit environment. Safe to run again: what exists is
 * updated to match, so each role gets back exactly the permissions listed there.
 */
export async function writePolicy(api: PolicyApi, log: Log): Promise<void> {
  const { key: _tenantKey, ...tenantUpdate } = tenant;
  const { key: _resourceKey, ...resourceUpdate } = resource;
  await createOrUpdate(
    `tenant ${TENANT}`,
    // Permit write: the tenant (api.tenants.create, or api.tenants.update when it exists).
    () => api.tenants.create(tenant),
    () => api.tenants.update(TENANT, tenantUpdate),
    log,
  );
  // The roles' permissions refer to the resource's actions, so the resource goes first.
  await createOrUpdate(
    `resource ${CARD}`,
    // Permit write: the card resource and its actions (api.resources.create or update).
    () => api.resources.create(resource),
    () => api.resources.update(CARD, resourceUpdate),
    log,
  );
  for (const { key, ...role } of roles) {
    const permissions = [...role.permissions];
    await createOrUpdate(
      `role ${key}`,
      // Permit write: the role and its permissions (api.roles.create or update).
      () => api.roles.create({ key, ...role, permissions }),
      () => api.roles.update(key, { ...role, permissions }),
      log,
    );
  }
}
