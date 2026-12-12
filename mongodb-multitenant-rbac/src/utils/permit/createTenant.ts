import { PermitError } from '#src/lib/errors';
import permit from '#src/lib/permit';

/** Creates a tenant in Permit for a new company, keyed by the company's `_id`. */
const createTenant = async ({ name, key }: { name: string; key: string }): Promise<void> => {
  try {
    // Permit write: a new tenant (api.tenants.create).
    await permit.api.tenants.create({ key, name });
  } catch (err) {
    throw new PermitError(`Could not create tenant ${key} in Permit`, err);
  }
};

export default createTenant;
