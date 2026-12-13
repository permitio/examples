import { Permit, PermitApiError } from 'permitio';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_PASSWORD, DEMO_USERS, TENANT } from '#shared/demo';
import { writeEmulatorUsers } from '#setup/emulator-users';
import { CONDITION_SET_RULES, CONDITION_SETS, RESOURCES, ROLES } from '#setup/policy';
import { runSetup, SetupError, setupClient, type SetupClient } from '#setup/setup';

vi.mock('permitio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('permitio')>()),
  Permit: vi.fn(function Permit() {
    return { config: {} };
  }),
}));

/** An error as the SDK throws it when Permit's API answers `status`. */
function apiError(status: number): PermitApiError<unknown> {
  const message = `Request failed with status code ${status}`;
  const axiosError = { message, response: { status, data: { message: 'from Permit' } } };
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
    resourceAttributes: { create: ok() },
    roles: { create: ok(), update: ok() },
    conditionSets: { create: ok(), update: ok() },
    conditionSetRules: { create: ok() },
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

  it('creates Order with the cost attribute and the vendor instance role', () => {
    expect(api.resources.create).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'Order',
        attributes: { cost: expect.objectContaining({ type: 'number' }) },
        roles: { vendor: { name: 'Vendor', permissions: ['read', 'fulfill'] } },
      }),
    );
  });

  it('creates the number_of_rides user attribute', () => {
    expect(api.resourceAttributes.create).toHaveBeenCalledWith(
      '__user',
      expect.objectContaining({ key: 'number_of_rides', type: 'number' }),
    );
  });

  it('creates the four roles, without fulfill for vendors or deliver for riders', () => {
    expect(api.roles.create.mock.calls.map(([role]) => (role as { key: string }).key)).toEqual([
      'customer',
      'vendor',
      'rider',
      'admin',
    ]);
    expect(api.roles.create).toHaveBeenCalledWith({
      key: 'rider',
      name: 'Rider',
      permissions: ['Order:read'],
    });
  });

  it('creates the condition sets and their rules', () => {
    expect(api.conditionSets.create).toHaveBeenCalledTimes(CONDITION_SETS.length);
    expect(api.conditionSets.create).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'free_delivery_orders',
        type: 'resourceset',
        resource_id: 'Order',
        conditions: { allOf: [{ allOf: [{ 'resource.cost': { 'greater-than-equals': 500 } }] }] },
      }),
    );
    expect(api.conditionSetRules.create).toHaveBeenCalledWith({
      user_set: 'eligible_riders',
      permission: 'Order:deliver',
      resource_set: 'free_delivery_orders',
    });
  });

  it('makes sure the default tenant exists', () => {
    expect(api.tenants.create).toHaveBeenCalledWith({ key: TENANT, name: 'Default Tenant' });
  });

  it('syncs each demo user with its email, name and role', () => {
    expect(api.users.sync).toHaveBeenCalledTimes(DEMO_USERS.length);
    expect(api.users.sync).toHaveBeenCalledWith({
      key: 'rider1',
      email: 'rider1@example.com',
      first_name: 'Rita Rider',
    });
    expect(api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'admin1',
      role: 'admin',
      tenant: TENANT,
    });
  });

  it('logs one line per object, saying what it did', () => {
    expect(lines).toContain('  created  resource Order');
    expect(lines).toContain('  created  userset eligible_riders');
    expect(lines).toContain(
      '  created  rule customer may Order:create-with-free-delivery on free_delivery_orders',
    );
    expect(lines).toContain('  synced   user rider1');
    expect(lines).toContain('  assigned role admin for admin1');
  });
});

describe('runSetup on an environment that has everything (a re-run)', () => {
  beforeEach(async () => {
    const creates = [
      api.resources.create,
      api.resourceAttributes.create,
      api.roles.create,
      api.conditionSets.create,
      api.conditionSetRules.create,
      api.tenants.create,
      api.roleAssignments.assign,
    ];
    for (const create of creates) create.mockRejectedValue(apiError(409));
    await runSetup(asClient(api), log);
  });

  it('updates each resource, role and condition set', () => {
    const order = RESOURCES.find((resource) => resource.key === 'Order');
    expect(api.resources.update).toHaveBeenCalledWith('Order', {
      name: 'Order',
      actions: order?.actions,
      attributes: order?.attributes,
      roles: order?.roles,
    });
    expect(api.resources.update).toHaveBeenCalledWith('Meal', {
      name: 'Meal',
      actions: RESOURCES.find((resource) => resource.key === 'Meal')?.actions,
      attributes: {},
      roles: {},
    });
    const admin = ROLES.find((role) => role.key === 'admin');
    expect(api.roles.update).toHaveBeenCalledWith('admin', {
      name: 'Admin',
      permissions: admin?.permissions,
    });
    expect(api.conditionSets.update).toHaveBeenCalledTimes(CONDITION_SETS.length);
  });

  it('reports what existed and what it updated', () => {
    expect(lines).toContain('  updated  role admin');
    expect(lines).toContain('  exists   user attribute number_of_rides');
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

describe('writeEmulatorUsers', () => {
  const fakeAuth = () => ({
    createUser: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
    updateUser: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
  });
  type FakeAuth = ReturnType<typeof fakeAuth>;
  const write = (auth: FakeAuth) => writeEmulatorUsers(auth as never, log);

  it('creates each demo user with its fixed uid and the demo password', async () => {
    const auth = fakeAuth();
    await write(auth);
    expect(auth.createUser).toHaveBeenCalledTimes(DEMO_USERS.length);
    expect(auth.createUser).toHaveBeenCalledWith({
      uid: 'vendor2',
      email: 'vendor2@example.com',
      displayName: 'Sushi Spot',
      password: DEMO_PASSWORD,
    });
  });

  it('resets a user that exists', async () => {
    const auth = fakeAuth();
    auth.createUser.mockRejectedValue(
      Object.assign(new Error('exists'), {
        code: 'auth/uid-already-exists',
      }),
    );
    await write(auth);
    expect(auth.updateUser).toHaveBeenCalledWith('admin1', {
      email: 'admin1@example.com',
      displayName: 'Ada Admin',
      password: DEMO_PASSWORD,
    });
    expect(lines).toContain('  updated  admin1@example.com (admin1)');
  });

  it('stops on any other error', async () => {
    const auth = fakeAuth();
    auth.createUser.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:9099'));
    await expect(write(auth)).rejects.toThrow('ECONNREFUSED');
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
});

describe('the policy', () => {
  const actionsOf = (key: string) =>
    Object.keys(RESOURCES.find((resource) => resource.key === key)?.actions ?? {});
  const permissions = RESOURCES.flatMap((resource) =>
    actionsOf(resource.key).map((action) => `${resource.key}:${action}`),
  );
  const setKeys = CONDITION_SETS.map((set) => set.key);
  const roleKeys = ROLES.map((role) => role.key as string);

  it('grants roles and rules only actions the resources declare', () => {
    for (const role of ROLES) {
      for (const permission of role.permissions) expect(permissions).toContain(permission);
    }
    for (const rule of CONDITION_SET_RULES) expect(permissions).toContain(rule.permission);
  });

  it('has rules only between known sets and roles', () => {
    for (const rule of CONDITION_SET_RULES) {
      expect([...setKeys, ...roleKeys]).toContain(rule.user_set);
      expect(setKeys).toContain(rule.resource_set);
    }
  });

  it('has a role for every demo user', () => {
    for (const user of DEMO_USERS) expect(roleKeys).toContain(user.role);
  });
});
