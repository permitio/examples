import { Permit, PermitApiError } from 'permitio';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { users } from '#app/data/users';
import { ACTIONS, RESOURCES, TENANT } from '#app/permissions';
import { POLICY_RESOURCES, POLICY_ROLES } from '#setup/policy';
import { runSetup, SetupError, setupClient, type SetupClient } from '#setup/setup';

vi.mock('permitio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('permitio')>()),
  Permit: vi.fn(function Permit() {
    return { config: {} };
  }),
}));

/** An error as the SDK throws it when Permit's API answers `status`. */
function apiError(status: number): PermitApiError {
  const message = `Request failed with status code ${status}`;
  const axiosError = {
    isAxiosError: true,
    message,
    response: { status, data: { message: 'from Permit' } },
  };
  return new PermitApiError(
    message,
    axiosError as unknown as ConstructorParameters<typeof PermitApiError>[1],
  );
}

/** The API methods setup calls, each resolving unless a test says otherwise. */
function fakeApi() {
  const ok = () => vi.fn(async (..._args: unknown[]): Promise<unknown> => ({}));
  return {
    resources: { create: ok(), update: ok() },
    roles: { create: ok(), update: ok() },
    tenants: { create: ok() },
    users: { sync: ok() },
    roleAssignments: { assign: ok() },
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

  it("creates the post's five resources with their actions", () => {
    expect(api.resources.create.mock.calls.map(([r]) => (r as { key: string }).key)).toEqual([
      'projects',
      'tasks',
      'teams',
      'reports',
      'settings',
    ]);
    expect(api.resources.create).toHaveBeenCalledWith({
      key: 'projects',
      name: 'Projects',
      actions: { create: {}, read: {}, update: {}, delete: {} },
    });
    expect(api.resources.create).toHaveBeenCalledWith({
      key: 'settings',
      name: 'Settings',
      actions: { read: {}, update: {} },
    });
  });

  it('creates the four roles with their permissions', () => {
    expect(api.roles.create.mock.calls.map(([role]) => (role as { key: string }).key)).toEqual([
      'admin',
      'project_manager',
      'team_member',
      'viewer',
    ]);
    expect(api.roles.create).toHaveBeenCalledWith({
      key: 'viewer',
      name: 'Viewer',
      permissions: ['projects:read', 'tasks:read', 'reports:read'],
    });
  });

  it('makes sure the default tenant exists', () => {
    expect(api.tenants.create).toHaveBeenCalledWith({ key: TENANT, name: 'Default Tenant' });
  });

  it('syncs each demo user with their name and email, and assigns their role', () => {
    expect(api.users.sync).toHaveBeenCalledTimes(users.length);
    expect(api.users.sync).toHaveBeenCalledWith({
      key: 'jane.doe@taskflow.com',
      email: 'jane.doe@taskflow.com',
      first_name: 'Jane',
      last_name: 'Doe',
    });
    expect(api.roleAssignments.assign).toHaveBeenCalledTimes(users.length);
    expect(api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'jamie.chen@taskflow.com',
      role: 'team_member',
      tenant: TENANT,
    });
  });

  it('logs one line per object, saying what it did', () => {
    expect(lines).toContain('  created  resource settings');
    expect(lines).toContain('  created  tenant default');
    expect(lines).toContain('  synced   user taylor.wong@taskflow.com');
    expect(lines).toContain('  assigned role admin for alex.smith@taskflow.com');
  });
});

describe('runSetup on an environment that has everything (a re-run)', () => {
  beforeEach(async () => {
    for (const create of [api.resources.create, api.roles.create, api.tenants.create]) {
      create.mockRejectedValue(apiError(409));
    }
    api.roleAssignments.assign.mockRejectedValue(apiError(409));
    await runSetup(asClient(api), log);
  });

  it('updates each role to its permissions', () => {
    const admin = POLICY_ROLES.find((role) => role.key === 'admin');
    expect(api.roles.update).toHaveBeenCalledWith('admin', {
      name: 'Admin',
      permissions: admin?.permissions,
    });
  });

  it('updates each resource to its actions', () => {
    expect(api.resources.update).toHaveBeenCalledWith('settings', {
      actions: { read: {}, update: {} },
    });
  });

  it('reports what existed and what it updated', () => {
    expect(lines).toContain('  updated  role admin');
    expect(lines).toContain('  exists   tenant default');
    expect(lines).toContain('  exists   role viewer for taylor.wong@taskflow.com');
  });
});

describe('runSetup when Permit refuses', () => {
  it("stops at the first error, naming the object and keeping Permit's explanation", async () => {
    api.roles.create.mockRejectedValue(apiError(422));

    const run = runSetup(asClient(api), log);

    await expect(run).rejects.toBeInstanceOf(SetupError);
    await expect(run).rejects.toThrow(
      'role admin: Request failed with status code 422 {"message":"from Permit"}',
    );
    expect(api.users.sync).not.toHaveBeenCalled();
  });

  it('fails when an update after a 409 fails', async () => {
    api.resources.create.mockRejectedValue(apiError(409));
    api.resources.update.mockRejectedValue(apiError(403));

    await expect(runSetup(asClient(api), log)).rejects.toThrow('resource projects: ');
  });

  it('fails on a network error', async () => {
    api.resources.create.mockRejectedValue(new Error('getaddrinfo ENOTFOUND api.test'));

    await expect(runSetup(asClient(api), log)).rejects.toThrow(
      'resource projects: getaddrinfo ENOTFOUND api.test',
    );
  });
});

describe('setupClient', () => {
  beforeEach(() => vi.mocked(Permit).mockClear());

  it('writes to PERMIT_API_URL with the SDK log off', () => {
    setupClient({
      PERMIT_API_KEY: 'test-api-key',
      PERMIT_API_URL: 'http://host.docker.internal:8000',
    });

    expect(Permit).toHaveBeenCalledWith({
      token: 'test-api-key',
      apiUrl: 'http://host.docker.internal:8000',
      log: { level: 'silent' },
    });
  });

  it("defaults to Permit's cloud API", () => {
    setupClient({ PERMIT_API_KEY: 'test-api-key', PERMIT_API_URL: '' });

    expect(Permit).toHaveBeenCalledWith(
      expect.objectContaining({ apiUrl: 'https://api.permit.io' }),
    );
  });

  it('fails with a pointer to .env when there is no key', () => {
    expect(() => setupClient({})).toThrow('PERMIT_API_KEY is not set.');
  });
});

describe('the policy', () => {
  const declared = RESOURCES.flatMap((resource) =>
    ACTIONS[resource].map((action) => `${resource}:${action}`),
  );
  const permissionsOf = (key: string) =>
    POLICY_ROLES.find((role) => role.key === key)?.permissions ?? [];

  it('declares each resource with the actions the dashboard checks', () => {
    for (const resource of POLICY_RESOURCES) {
      expect(Object.keys(resource.actions ?? {})).toEqual(ACTIONS[resource.key as 'tasks']);
    }
  });

  it('grants roles only actions the resources declare', () => {
    for (const role of POLICY_ROLES) {
      for (const permission of role.permissions) expect(declared).toContain(permission);
    }
  });

  it('gives admin every permission, and settings to no one else', () => {
    expect(permissionsOf('admin')).toEqual(declared);
    for (const role of ['project_manager', 'team_member', 'viewer']) {
      expect(permissionsOf(role).filter((p) => p.startsWith('settings:'))).toEqual([]);
    }
  });

  it('lets no role but admin delete anything', () => {
    for (const role of ['project_manager', 'team_member', 'viewer']) {
      expect(permissionsOf(role).filter((p) => p.endsWith(':delete'))).toEqual([]);
    }
  });

  it('has a role for every demo user', () => {
    const roles = POLICY_ROLES.map((role) => role.key);
    for (const user of users) expect(roles).toContain(user.role);
  });
});
