import { Permit, PermitApiError } from 'permitio';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_USERS, TENANT } from '#shared/demo';
import { RESOURCES, ROLES } from '#setup/policy';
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

  it('creates Meal and Order with their actions', () => {
    expect(api.resources.create).toHaveBeenCalledWith({
      key: 'Meal',
      name: 'Meal',
      actions: { create: {}, read: {}, update: {}, delete: {} },
    });
    expect(api.resources.create).toHaveBeenCalledWith({
      key: 'Order',
      name: 'Order',
      actions: { create: {}, read: {}, fulfill: {}, 'assign-rider': {}, deliver: {} },
    });
  });

  it('creates the four roles, giving vendors fulfill and riders deliver', () => {
    expect(api.roles.create.mock.calls.map(([role]) => (role as { key: string }).key)).toEqual([
      'customer',
      'vendor',
      'rider',
      'admin',
    ]);
    expect(api.roles.create).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'vendor',
        permissions: expect.arrayContaining(['Order:fulfill']),
      }),
    );
    expect(api.roles.create).toHaveBeenCalledWith({
      key: 'rider',
      name: 'Rider',
      permissions: ['Meal:read', 'Order:read', 'Order:deliver'],
    });
  });

  it('makes sure the default tenant exists', () => {
    expect(api.tenants.create).toHaveBeenCalledWith({ key: TENANT, name: 'Default Tenant' });
  });

  it('creates each demo user with its role in the default tenant', () => {
    expect(api.users.sync).toHaveBeenCalledTimes(DEMO_USERS.length);
    expect(api.users.sync).toHaveBeenCalledWith({ key: 'rider1' });
    expect(api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'admin1',
      role: 'admin',
      tenant: TENANT,
    });
    expect(api.roleAssignments.assign).toHaveBeenCalledTimes(DEMO_USERS.length);
  });

  it('logs one line per object, saying what it did', () => {
    expect(lines).toContain('  created  resource Order');
    expect(lines).toContain('  created  tenant default');
    expect(lines).toContain('  synced   user rider1');
    expect(lines).toContain('  assigned role admin for admin1');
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
    const admin = ROLES.find((role) => role.key === 'admin');
    expect(api.roles.update).toHaveBeenCalledWith('admin', {
      name: 'Admin',
      permissions: admin?.permissions,
    });
  });

  it('updates each resource to its actions', () => {
    expect(api.resources.update).toHaveBeenCalledWith('Order', {
      actions: RESOURCES.find((resource) => resource.key === 'Order')?.actions,
    });
  });

  it('reports what existed and what it updated', () => {
    expect(lines).toContain('  updated  role admin');
    expect(lines).toContain('  exists   tenant default');
    expect(lines).toContain('  exists   role customer for customer1');
  });
});

describe('runSetup when Permit refuses', () => {
  it("stops at the first error, naming the object and keeping Permit's explanation", async () => {
    api.roles.create.mockRejectedValue(apiError(422));

    const run = runSetup(asClient(api), log);

    await expect(run).rejects.toBeInstanceOf(SetupError);
    await expect(run).rejects.toThrow(
      'role customer: Request failed with status code 422 {"message":"from Permit"}',
    );
    expect(api.users.sync).not.toHaveBeenCalled();
  });

  it('fails when an update after a 409 fails', async () => {
    api.resources.create.mockRejectedValue(apiError(409));
    api.resources.update.mockRejectedValue(apiError(403));

    await expect(runSetup(asClient(api), log)).rejects.toThrow('resource Meal: ');
  });

  it('fails on a network error', async () => {
    api.resources.create.mockRejectedValue(new Error('getaddrinfo ENOTFOUND api.test'));

    await expect(runSetup(asClient(api), log)).rejects.toThrow(
      'resource Meal: getaddrinfo ENOTFOUND api.test',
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
  const actionsOf = (key: string) =>
    Object.keys(RESOURCES.find((resource) => resource.key === key)?.actions ?? {});
  const permissions = RESOURCES.flatMap((resource) =>
    actionsOf(resource.key).map((action) => `${resource.key}:${action}`),
  );

  it('grants roles only actions the resources declare', () => {
    for (const role of ROLES) {
      for (const permission of role.permissions) expect(permissions).toContain(permission);
    }
  });

  it('gives admin every permission', () => {
    expect(ROLES.find((role) => role.key === 'admin')?.permissions).toEqual(permissions);
  });

  it('has a role for every demo user', () => {
    const roles = ROLES.map((role) => role.key);
    for (const user of DEMO_USERS) expect(roles).toContain(user.role);
  });
});
