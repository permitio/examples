import { PermitError } from '#src/lib/errors';
import permit from '#src/lib/permit';

/** Creates a resource instance in Permit, such as a new ticket in its company's tenant. */
const createResourceInstance = async ({
  key,
  resource,
  tenant,
}: {
  key: string;
  resource: string;
  tenant: string;
}): Promise<void> => {
  try {
    // Permit write: a new resource instance (api.resourceInstances.create).
    await permit.api.resourceInstances.create({ key, resource, tenant });
  } catch (err) {
    throw new PermitError(`Could not create ${resource}:${key} in Permit`, err);
  }
};

export default createResourceInstance;
