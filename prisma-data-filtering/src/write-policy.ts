import type { Permit } from 'permitio';
import { DEMO_USERS } from '#src/demo-data';
import { describeError } from '#src/errors';
import { ASSIGNMENTS, INSTANCES, POLICY, TENANT, toResourceCreate, TUPLES } from '#src/policy';

type Api = Permit['api'];

/** The parts of the Permit SDK's API client that setup uses. Tests replace it. */
export interface PolicyApi {
  resources: Pick<Api['resources'], 'list' | 'create' | 'replace'>;
  resourceInstances: Pick<Api['resourceInstances'], 'list' | 'create'>;
  relationshipTuples: Pick<Api['relationshipTuples'], 'list' | 'create'>;
  users: Pick<Api['users'], 'sync'>;
  roleAssignments: Pick<Api['roleAssignments'], 'list' | 'assign' | 'unassign'>;
}

export type Log = (line: string) => void;

const PAGE_SIZE = 100;

/** Runs one API call, and names what it was writing when it fails. */
async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw new Error(`${label}: ${describeError(err)}`, { cause: err });
  }
}

/** Reads every page of a list. */
async function listAll<T>(label: string, page: (page: number) => Promise<T[]>): Promise<T[]> {
  const items: T[] = [];
  for (let number = 1; ; number += 1) {
    const batch = await step(label, () => page(number));
    items.push(...batch);
    if (batch.length < PAGE_SIZE) return items;
  }
}

const assignmentId = (a: { user: string; role: string; resource_instance?: string | undefined }) =>
  `${a.user} ${a.role} ${a.resource_instance ?? ''}`;

/**
 * Writes the policy and the demo users' roles in src/policy.ts to the Permit environment of the API
 * key. Each list is read first, and only what is missing is created, so it is safe to run again. A
 * resource that exists is replaced with this definition, and a demo user's roles go back to the
 * starting ones.
 */
export async function writePolicy(api: PolicyApi, log: Log): Promise<void> {
  const existing = await step('list resources', () => api.resources.list());
  const resources = new Set(existing.map((r) => r.key));
  // In order: a resource's derived roles refer to the roles of the resource above it.
  for (const { key, ...resource } of POLICY.map(toResourceCreate)) {
    if (resources.has(key)) {
      await step(`replace resource ${key}`, () => api.resources.replace(key, resource));
      log(`replaced resource ${key}`);
    } else {
      await step(`create resource ${key}`, () => api.resources.create({ key, ...resource }));
      log(`created resource ${key}`);
    }
  }

  const instances = new Set(
    (
      await listAll('list resource instances', (page) =>
        api.resourceInstances.list({ tenant: TENANT, page, perPage: PAGE_SIZE }),
      )
    ).map((i) => `${i.resource}:${i.key}`),
  );
  for (const instance of INSTANCES) {
    const id = `${instance.resource}:${instance.key}`;
    if (instances.has(id)) continue;
    await step(`create instance ${id}`, () =>
      api.resourceInstances.create({ ...instance, tenant: TENANT }),
    );
    log(`created instance ${id}`);
  }

  const tuples = new Set(
    (
      await listAll('list relationship tuples', (page) =>
        api.relationshipTuples.list({ tenant: TENANT, page, perPage: PAGE_SIZE }),
      )
    ).map((t) => `${t.subject} ${t.relation} ${t.object}`),
  );
  for (const tuple of TUPLES) {
    const id = `${tuple.subject} ${tuple.relation} ${tuple.object}`;
    if (tuples.has(id)) continue;
    await step(`create tuple ${id}`, () =>
      api.relationshipTuples.create({ ...tuple, tenant: TENANT }),
    );
    log(`created tuple ${id}`);
  }

  for (const user of DEMO_USERS) {
    await step(`sync user ${user.key}`, () => api.users.sync({ key: user.key, email: user.key }));
    const wanted = ASSIGNMENTS.filter((a) => a.user === user.key);
    const current = await step(`list the roles of ${user.key}`, () =>
      api.roleAssignments.list({ user: user.key, tenant: TENANT, perPage: PAGE_SIZE }),
    );
    const held = new Set(current.map(assignmentId));
    for (const assignment of wanted) {
      if (held.has(assignmentId(assignment))) continue;
      await step(`assign ${assignmentId(assignment)}`, () =>
        api.roleAssignments.assign({ ...assignment, tenant: TENANT }),
      );
      log(`assigned ${assignment.role} on ${assignment.resource_instance} to ${user.key}`);
    }
    const kept = new Set(wanted.map(assignmentId));
    for (const extra of current.filter((a) => !kept.has(assignmentId(a)))) {
      await step(`unassign ${assignmentId(extra)}`, () =>
        api.roleAssignments.unassign({
          user: extra.user,
          role: extra.role,
          tenant: TENANT,
          ...(extra.resource_instance === undefined
            ? {}
            : { resource_instance: extra.resource_instance }),
        }),
      );
      log(`unassigned ${extra.role} on ${extra.resource_instance ?? TENANT} from ${user.key}`);
    }
    log(`synced user ${user.key}`);
  }
}
