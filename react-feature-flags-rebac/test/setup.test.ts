import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RELATIONSHIP_TUPLES,
  RESOURCE_INSTANCES,
  RESOURCES,
  ROLE_ASSIGNMENTS,
} from '#setup/policy';
import { runSetup, SetupError, setupClient, type SetupClient } from '#setup/setup';
import { apiError } from '#test/fake-permit';

/** The API methods setup calls, each resolving unless a test says otherwise. */
function fakeApi() {
  const ok = () => vi.fn(async (..._args: unknown[]): Promise<unknown> => ({}));
  return {
    resources: { create: ok(), update: ok() },
    tenants: { create: ok() },
    users: { sync: ok() },
    resourceInstances: { create: ok() },
    relationshipTuples: { create: ok() },
    roleAssignments: {
      assign: ok(),
      unassign: ok(),
      list: vi.fn(async (_query: { user: string }): Promise<unknown[]> => []),
    },
  };
}

type FakeApi = ReturnType<typeof fakeApi>;
const asClient = (api: FakeApi) => ({ api }) as unknown as SetupClient;

let api: FakeApi;
let lines: string[];
const log = (line: string) => lines.push(line);

beforeEach(() => {
  api = fakeApi();
  lines = [];
});

describe('runSetup on an empty environment', () => {
  beforeEach(() => runSetup(asClient(api), log));

  it('creates Category before Document, whose relation and derivations refer to it', () => {
    const keys = api.resources.create.mock.calls.map(
      ([resource]) => (resource as { key: string }).key,
    );
    expect(keys).toEqual(['Category', 'Document']);
  });

  it('makes Category the parent of Document and derives document roles from category roles', () => {
    const document = api.resources.create.mock.calls[1]?.[0] as {
      relations?: unknown;
      roles: Record<string, { granted_to?: { users_with_role?: unknown } }>;
    };
    expect(document.relations).toEqual({ parent: 'Category' });
    expect(document.roles['Editor']?.granted_to?.users_with_role).toEqual([
      { role: 'Admin', on_resource: 'Category', linked_by_relation: 'parent' },
      { role: 'Editor', on_resource: 'Category', linked_by_relation: 'parent' },
    ]);
    expect(document.roles['Viewer']?.granted_to?.users_with_role).toEqual([
      { role: 'Viewer', on_resource: 'Category', linked_by_relation: 'parent' },
    ]);
  });

  it('creates every instance, tuple and starting role assignment', () => {
    expect(api.resourceInstances.create.mock.calls.map(([i]) => i)).toEqual(RESOURCE_INSTANCES);
    expect(api.relationshipTuples.create.mock.calls.map(([t]) => t)).toEqual(RELATIONSHIP_TUPLES);
    expect(api.roleAssignments.assign.mock.calls.map(([a]) => a)).toEqual(ROLE_ASSIGNMENTS);
    expect(api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'emma@example.com',
      role: 'Viewer',
      resource_instance: 'Category:hr',
      tenant: 'default',
    });
  });

  it('syncs the four demo users with their names', () => {
    expect(api.users.sync).toHaveBeenCalledTimes(4);
    expect(api.users.sync).toHaveBeenCalledWith({
      key: 'admin@example.com',
      email: 'admin@example.com',
      first_name: 'Ada',
      last_name: 'Admin',
    });
  });
});

describe('runSetup on an environment that has it all', () => {
  it('updates the resources, keeps the instances and logs each step', async () => {
    api.resources.create.mockRejectedValue(apiError(409));
    api.tenants.create.mockRejectedValue(apiError(409));
    api.resourceInstances.create.mockRejectedValue(apiError(409));
    api.relationshipTuples.create.mockRejectedValue(apiError(409));
    api.roleAssignments.assign.mockRejectedValue(apiError(409));
    await runSetup(asClient(api), log);

    const { key: _key, ...category } = RESOURCES[0] ?? { key: '' };
    expect(api.resources.update).toHaveBeenCalledWith('Category', category);
    expect(lines).toContain('  updated  resource Document');
    expect(lines).toContain('  exists   instance Category:finance');
    expect(lines).toContain('  ensured  tuple Category:hr parent Document:salary_report');
    expect(lines).toContain('  ensured  role Editor on Category:finance for lisa@example.com');
  });

  it('takes back the roles the demo gave since the last run', async () => {
    api.roleAssignments.list.mockImplementation(async ({ user }) =>
      user === 'john@example.com'
        ? [{ user, role: 'Viewer', resource_instance: 'Category:finance' }]
        : user === 'lisa@example.com'
          ? [{ user, role: 'Editor', resource_instance: 'Category:finance' }]
          : [],
    );
    await runSetup(asClient(api), log);

    expect(api.roleAssignments.unassign).toHaveBeenCalledTimes(1);
    expect(api.roleAssignments.unassign).toHaveBeenCalledWith({
      user: 'john@example.com',
      role: 'Viewer',
      tenant: 'default',
      resource_instance: 'Category:finance',
    });
    expect(lines).toContain('  removed  role Viewer on Category:finance for john@example.com');
  });
});

describe('runSetup failures', () => {
  it('stops at the first error that is not a 409, and names the step', async () => {
    api.relationshipTuples.create.mockRejectedValue(apiError(422));
    const run = runSetup(asClient(api), log);
    await expect(run).rejects.toBeInstanceOf(SetupError);
    await expect(run).rejects.toThrow(
      'tuple Category:finance parent Document:budget_report: Request failed with status code 422 {"message":"from Permit"}',
    );
    expect(api.roleAssignments.assign).not.toHaveBeenCalled();
  });

  it('names a failed resource update', async () => {
    api.resources.create.mockRejectedValue(apiError(409));
    api.resources.update.mockRejectedValue(apiError(400));
    await expect(runSetup(asClient(api), log)).rejects.toThrow('resource Category: Request failed');
  });
});

describe('setupClient', () => {
  it('needs PERMIT_API_KEY', () => {
    expect(() => setupClient({})).toThrow('PERMIT_API_KEY is not set');
  });

  it('defaults to Permit cloud and takes PERMIT_API_URL when set', () => {
    expect(setupClient({ PERMIT_API_KEY: 'k' }).config.apiUrl).toBe('https://api.permit.io');
    expect(
      setupClient({ PERMIT_API_KEY: 'k', PERMIT_API_URL: 'http://localhost:8000' }).config.apiUrl,
    ).toBe('http://localhost:8000');
  });
});
