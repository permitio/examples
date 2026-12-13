import type { Permit } from 'permitio';
import { describeError } from '#src/errors';
import { RESOURCES, ROLES } from '#src/policy';

type Api = Permit['api'];

/** The parts of the Permit SDK's API client the policy setup uses. Tests replace it. */
export interface PolicyApi {
  resources: Pick<Api['resources'], 'list' | 'create' | 'update'>;
  roles: Pick<Api['roles'], 'list' | 'create' | 'update'>;
}

export type Log = (line: string) => void;

async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw new Error(`${label}: ${describeError(err)}`, { cause: err });
  }
}

/**
 * Writes the example's policy to a Permit environment: the `board` and `task` resources, and the
 * `admin` and `viewer` roles. What is there already is brought back to this definition, so it is
 * safe to run again. It reads each list first rather than relying on a 409 from a create, because
 * the SDK logs every failed call as an error. Updating a role sets its permissions to exactly
 * these. Tenants are not written here: the app creates one for each list.
 */
export async function writePolicy(api: PolicyApi, log: Log): Promise<void> {
  const resources = await step('list resources', () => api.resources.list());
  for (const resource of RESOURCES) {
    const { key, ...update } = resource;
    if (resources.some((r) => r.key === key)) {
      await step(`update resource ${key}`, () => api.resources.update(key, update));
      log(`updated resource ${key}: ${Object.keys(resource.actions).join(', ')}`);
    } else {
      await step(`create resource ${key}`, () => api.resources.create(resource));
      log(`created resource ${key}: ${Object.keys(resource.actions).join(', ')}`);
    }
  }

  const roles = await step('list roles', () => api.roles.list());
  for (const role of ROLES) {
    const { key, name, description } = role;
    const permissions = [...role.permissions];
    if (roles.some((r) => r.key === key)) {
      await step(`update role ${key}`, () =>
        api.roles.update(key, { name, description, permissions }),
      );
      log(`updated role ${key}: ${permissions.join(', ')}`);
    } else {
      await step(`create role ${key}`, () =>
        api.roles.create({ key, name, description, permissions }),
      );
      log(`created role ${key}: ${permissions.join(', ')}`);
    }
  }
}
