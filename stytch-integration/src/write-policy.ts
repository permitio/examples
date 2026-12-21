import type { Permit } from 'permitio';
import { describeError } from '#src/permit';
import { DOCUMENT, ROLES } from '#src/policy';

type Api = Permit['api'];

/** The parts of the Permit SDK's API client the setup uses. Tests replace it. */
export interface PolicyApi {
  resources: Pick<Api['resources'], 'list' | 'create' | 'update'>;
  roles: Pick<Api['roles'], 'list' | 'create' | 'update'>;
}

export type Log = (line: string) => void;

/** Runs one API call, labelling any error with what was being written. */
async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw new Error(`${label}: ${describeError(err)}`, { cause: err });
  }
}

/**
 * Creates the `document` resource and the roles in ROLES in a Permit environment, or brings them
 * back to this definition when they are there already, so it is safe to run again. It reads each
 * list first rather than relying on a 409 from a create, because the SDK logs every failed call as
 * an error. Updating a role sets its permissions to exactly the ones in ROLES.
 */
export async function writePolicy(api: PolicyApi, log: Log): Promise<void> {
  // Permit read: the resources (api.resources.list).
  const resources = await step('list resources', () => api.resources.list());
  const { key, ...resourceUpdate } = DOCUMENT;
  if (resources.some((r) => r.key === key)) {
    // Permit write: the resource's name and actions (api.resources.update).
    await step(`update resource ${key}`, () => api.resources.update(key, resourceUpdate));
    log(`updated resource ${key}`);
  } else {
    // Permit write: a new resource (api.resources.create).
    await step(`create resource ${key}`, () => api.resources.create(DOCUMENT));
    log(`created resource ${key}`);
  }

  // Permit read: the roles (api.roles.list).
  const roles = await step('list roles', () => api.roles.list());
  for (const role of ROLES) {
    const { key: roleKey, name, description } = role;
    const permissions = [...role.permissions];
    if (roles.some((r) => r.key === roleKey)) {
      // Permit write: the role's permissions (api.roles.update).
      await step(`update role ${roleKey}`, () =>
        api.roles.update(roleKey, { name, description, permissions }),
      );
      log(`updated role ${roleKey}: ${permissions.join(', ')}`);
    } else {
      // Permit write: a new role (api.roles.create).
      await step(`create role ${roleKey}`, () =>
        api.roles.create({ key: roleKey, name, description, permissions }),
      );
      log(`created role ${roleKey}: ${permissions.join(', ')}`);
    }
  }
}
