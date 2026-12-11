import { PermitApiError } from 'permitio';
import { permit } from '#lib/permit';
import { CARD, resource, roles, tenant, TENANT } from '#lib/policy';

/**
 * Writes the policy in `lib/policy.ts` to the Permit environment of `PERMIT_API_KEY`. Safe to
 * re-run: what exists is updated to match, so the roles get back exactly the permissions listed
 * there.
 */

type Log = (line: string) => void;

function isConflict(error: unknown): boolean {
  return error instanceof PermitApiError && error.response?.status === 409;
}

/** Creates the object; when Permit answers 409 because it already exists, updates it instead. */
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
  } catch (error) {
    if (!isConflict(error)) throw new Error(`Could not create ${label}`, { cause: error });
  }
  try {
    await update();
  } catch (error) {
    throw new Error(`Could not update ${label}`, { cause: error });
  }
  log(`updated ${label}`);
}

export async function runSetup(log: Log): Promise<void> {
  const api = permit().api;
  const { key: _tenantKey, ...tenantUpdate } = tenant;
  const { key: _resourceKey, ...resourceUpdate } = resource;

  await createOrUpdate(
    `tenant ${TENANT}`,
    () => api.tenants.create(tenant),
    () => api.tenants.update(TENANT, tenantUpdate),
    log,
  );
  // The roles' permissions refer to the resource's actions, so the resource goes first.
  await createOrUpdate(
    `resource ${CARD}`,
    () => api.resources.create(resource),
    () => api.resources.update(CARD, resourceUpdate),
    log,
  );
  for (const { key, ...role } of roles) {
    await createOrUpdate(
      `role ${key}`,
      () => api.roles.create({ key, ...role }),
      () => api.roles.update(key, { ...role, permissions: role.permissions ?? [] }),
      log,
    );
  }
}
