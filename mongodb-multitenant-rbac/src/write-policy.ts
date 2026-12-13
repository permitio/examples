import type { Permit } from 'permitio';
import { describeError } from '#src/lib/errors';
import { DEFAULT_TENANT, ROLES, TICKET, TICKET_RESOURCE, TICKET_VIEWER } from '#src/policy';

type Api = Permit['api'];

/** The parts of the Permit SDK's API client the policy setup uses. Tests replace it. */
export interface PolicyApi {
  resources: Pick<Api['resources'], 'list' | 'create' | 'update'>;
  resourceRoles: Pick<Api['resourceRoles'], 'list' | 'create' | 'update'>;
  roles: Pick<Api['roles'], 'list' | 'create' | 'update'>;
  tenants: Pick<Api['tenants'], 'list' | 'create'>;
}

export type Log = (line: string) => void;

/** Runs one API call, labelling any error with what was being written. */
export async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw new Error(`${label}: ${describeError(err)}`, { cause: err });
  }
}

/**
 * Writes the blog post's policy to a Permit environment: the `Ticket` resource, its `Ticket#viewer`
 * instance role, the `admin`, `agent`, `customer` and `viewer` roles, and the `default` tenant.
 * What is there already is brought back to this definition, so it is safe to run again. It reads
 * each list first rather than relying on a 409 from a create, because the SDK logs every failed
 * call as an error. Updating a role sets its permissions to exactly these.
 */
export async function writePolicy(api: PolicyApi, log: Log): Promise<void> {
  // Permit read: the resources (api.resources.list).
  const resources = await step('list resources', () => api.resources.list());
  const { key, ...resourceUpdate } = TICKET_RESOURCE;
  if (resources.some((r) => r.key === key)) {
    // Permit write: the resource's name and actions (api.resources.update).
    await step(`update resource ${key}`, () => api.resources.update(key, resourceUpdate));
    log(`updated resource ${key}`);
  } else {
    // Permit write: a new resource (api.resources.create).
    await step(`create resource ${key}`, () => api.resources.create(TICKET_RESOURCE));
    log(`created resource ${key}`);
  }

  // Permit read: the resource's instance roles (api.resourceRoles.list).
  const resourceRoles = await step(`list ${TICKET} roles`, () =>
    api.resourceRoles.list({ resourceKey: TICKET }),
  );
  const viewer = {
    name: TICKET_VIEWER.name,
    description: TICKET_VIEWER.description,
    permissions: [...TICKET_VIEWER.permissions],
  };
  const viewerLabel = `${TICKET}#${TICKET_VIEWER.key}: ${viewer.permissions.join(', ')}`;
  if (resourceRoles.some((r) => r.key === TICKET_VIEWER.key)) {
    // Permit write: the instance role's permissions (api.resourceRoles.update).
    await step(`update role ${TICKET}#${TICKET_VIEWER.key}`, () =>
      api.resourceRoles.update(TICKET, TICKET_VIEWER.key, viewer),
    );
    log(`updated role ${viewerLabel}`);
  } else {
    // Permit write: a new instance role (api.resourceRoles.create).
    await step(`create role ${TICKET}#${TICKET_VIEWER.key}`, () =>
      api.resourceRoles.create(TICKET, { key: TICKET_VIEWER.key, ...viewer }),
    );
    log(`created role ${viewerLabel}`);
  }

  // Permit read: the top-level roles (api.roles.list).
  const roles = await step('list roles', () => api.roles.list());
  for (const role of ROLES) {
    const { key: roleKey, name, description } = role;
    const permissions = [...role.permissions];
    const label = `${roleKey}: ${permissions.join(', ') || 'no permissions'}`;
    if (roles.some((r) => r.key === roleKey)) {
      // Permit write: the role's permissions (api.roles.update).
      await step(`update role ${roleKey}`, () =>
        api.roles.update(roleKey, { name, description, permissions }),
      );
      log(`updated role ${label}`);
    } else {
      // Permit write: a new role (api.roles.create).
      await step(`create role ${roleKey}`, () =>
        api.roles.create({ key: roleKey, name, description, permissions }),
      );
      log(`created role ${label}`);
    }
  }

  // Permit read: the tenants (api.tenants.list). Sign-up puts every user in `default`.
  const tenants = await step('list tenants', () => api.tenants.list({ search: DEFAULT_TENANT }));
  if (!tenants.some((t) => t.key === DEFAULT_TENANT)) {
    // Permit write: the default tenant (api.tenants.create).
    await step(`create tenant ${DEFAULT_TENANT}`, () =>
      api.tenants.create({ key: DEFAULT_TENANT, name: 'Default Tenant' }),
    );
    log(`created tenant ${DEFAULT_TENANT}`);
  }
}
