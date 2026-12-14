import { describe, expect, it } from 'vitest';
import { ASSIGNMENTS, INSTANCES, POLICY, TUPLES } from '#src/policy';
import { type PolicyApi, writePolicy } from '#src/write-policy';

interface Assignment {
  user: string;
  role: string;
  tenant?: string;
  resource_instance?: string;
}

interface Page {
  page?: number;
  perPage?: number;
}

/**
 * An in-memory Permit API with the calls writePolicy makes. Each write is recorded as one line, and
 * lists answer one page at a time, as the real API does.
 */
function fakeApi() {
  const calls: string[] = [];
  const resources = new Set<string>();
  const instances: { resource: string; key: string }[] = [];
  const tuples: { subject: string; relation: string; object: string }[] = [];
  const assignments: Assignment[] = [];
  const users = new Set<string>();
  const page = <T>(items: T[], { page: number = 1, perPage = 30 }: Page) =>
    items.slice((number - 1) * perPage, number * perPage);

  const api = {
    resources: {
      list: async () => [...resources].map((key) => ({ key })),
      create: async ({ key }: { key: string }) => {
        calls.push(`create resource ${key}`);
        resources.add(key);
        return { key };
      },
      replace: async (key: string) => {
        calls.push(`replace resource ${key}`);
        return { key };
      },
    },
    resourceInstances: {
      list: async (query: Page) => page(instances, query),
      create: async ({ resource, key }: { resource: string; key: string }) => {
        calls.push(`create ${resource}:${key}`);
        instances.push({ resource, key });
        return { resource, key };
      },
    },
    relationshipTuples: {
      list: async (query: Page) => page(tuples, query),
      create: async (tuple: { subject: string; relation: string; object: string }) => {
        calls.push(`create tuple ${tuple.subject} ${tuple.object}`);
        tuples.push(tuple);
        return tuple;
      },
    },
    users: {
      sync: async ({ key }: { key: string }) => {
        users.add(key);
        return { key };
      },
    },
    roleAssignments: {
      list: async ({ user }: { user: string }) => assignments.filter((a) => a.user === user),
      assign: async (assignment: Assignment) => {
        calls.push(`assign ${assignment.role} on ${assignment.resource_instance}`);
        assignments.push(assignment);
        return assignment;
      },
      unassign: async (remove: Assignment) => {
        calls.push(`unassign ${remove.role} on ${remove.resource_instance ?? remove.tenant}`);
        const index = assignments.findIndex(
          (a) =>
            a.user === remove.user &&
            a.role === remove.role &&
            a.resource_instance === remove.resource_instance,
        );
        assignments.splice(index, 1);
      },
    },
  };
  return { api: api as unknown as PolicyApi, calls, assignments, users };
}

describe('writePolicy', () => {
  it('creates the resources in order, then every instance, tuple and role', async () => {
    const fake = fakeApi();
    await writePolicy(fake.api, () => {});
    expect(fake.calls.slice(0, 3)).toEqual(POLICY.map((r) => `create resource ${r.key}`));
    expect(fake.calls.filter((c) => c.startsWith('create ') && c.includes(':'))).toHaveLength(
      INSTANCES.length + TUPLES.length,
    );
    expect(fake.assignments).toHaveLength(ASSIGNMENTS.length);
    expect([...fake.users]).toEqual([
      'analyst@example.com',
      'manager@example.com',
      'rep@example.com',
      'guest@example.com',
    ]);
  });

  it('on a second run, replaces the resources and creates nothing', async () => {
    const fake = fakeApi();
    await writePolicy(fake.api, () => {});
    fake.calls.length = 0;
    await writePolicy(fake.api, () => {});
    expect(fake.calls).toEqual(POLICY.map((r) => `replace resource ${r.key}`));
  });

  it("takes back a demo user's role that is not in the starting state", async () => {
    const fake = fakeApi();
    await writePolicy(fake.api, () => {});
    fake.assignments.push(
      { user: 'rep@example.com', role: 'analyst', resource_instance: 'region:emea' },
      { user: 'guest@example.com', role: 'admin', tenant: 'default' },
    );
    fake.calls.length = 0;
    const lines: string[] = [];
    await writePolicy(fake.api, (line) => lines.push(line));
    expect(fake.calls.filter((c) => c.startsWith('unassign'))).toEqual([
      'unassign analyst on region:emea',
      'unassign admin on default',
    ]);
    expect(lines).toContain('unassigned analyst on region:emea from rep@example.com');
    expect(fake.assignments).toHaveLength(ASSIGNMENTS.length);
  });

  it('names the write that failed', async () => {
    const fake = fakeApi();
    fake.api.resources.create = async () => {
      throw Object.assign(new Error('Request failed'), {
        response: { status: 422, data: { detail: 'bad role' } },
      });
    };
    await expect(writePolicy(fake.api, () => {})).rejects.toThrow(
      'create resource region: Request failed (HTTP 422) {"detail":"bad role"}',
    );
  });
});
