import { Permit, PermitApiError } from 'permitio';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSONAS, TENANT } from '#shared/demo';
import { CONDITION_SET_RULES, CONDITION_SETS, ORDER_ROLES, RESOURCES, ROLES } from '#setup/policy';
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
    resourceAttributes: { create: ok(), update: ok() },
    resources: { create: ok(), update: ok() },
    resourceRoles: { create: ok(), update: ok() },
    conditionSets: { create: ok(), update: ok() },
    conditionSetRules: { create: ok() },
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

  it('declares the number_of_rides user attribute', () => {
    expect(api.resourceAttributes.create).toHaveBeenCalledWith('__user', {
      key: 'number_of_rides',
      type: 'number',
      description: 'Deliveries the rider has made',
    });
  });

  it('creates Meal, and Order with its actions and its cost attribute', () => {
    expect(api.resources.create).toHaveBeenCalledWith({
      key: 'Meal',
      name: 'Meal',
      actions: { create: {}, read: {}, update: {}, delete: {} },
    });
    expect(api.resources.create).toHaveBeenCalledWith({
      key: 'Order',
      name: 'Order',
      actions: {
        create: {},
        read: {},
        fulfill: {},
        'assign-rider': {},
        deliver: {},
        'create-with-free-delivery': {},
      },
      attributes: { cost: { type: 'number', description: 'The order total before delivery' } },
    });
  });

  it('creates the Order#Vendor instance role, which may fulfill', () => {
    expect(api.resourceRoles.create).toHaveBeenCalledWith('Order', {
      key: 'Vendor',
      name: 'Vendor',
      permissions: ['fulfill', 'read'],
    });
  });

  it('creates the four roles, with no fulfill for vendors and no deliver for riders', () => {
    expect(api.roles.create.mock.calls.map(([role]) => (role as { key: string }).key)).toEqual([
      'customer',
      'vendor',
      'rider',
      'admin',
    ]);
    for (const role of ['vendor', 'rider']) {
      const permissions = ROLES.find(({ key }) => key === role)?.permissions;
      expect(permissions).not.toContain('Order:fulfill');
      expect(permissions).not.toContain('Order:deliver');
    }
  });

  it('creates the condition sets, then the rules that use them', () => {
    expect(
      api.conditionSets.create.mock.calls.map(([set]) => (set as { key: string }).key),
    ).toEqual(['free_delivery_orders', 'paid_delivery_orders', 'eligible_riders']);
    expect(api.conditionSetRules.create).toHaveBeenCalledTimes(CONDITION_SET_RULES.length);
    expect(api.conditionSetRules.create).toHaveBeenCalledWith({
      user_set: 'eligible_riders',
      permission: 'Order:deliver',
      resource_set: 'free_delivery_orders',
    });
    const setsDone = api.conditionSets.create.mock.invocationCallOrder.at(-1) ?? 0;
    const firstRule = api.conditionSetRules.create.mock.invocationCallOrder[0] ?? 0;
    expect(firstRule).toBeGreaterThan(setsDone);
  });

  it('makes sure the default tenant exists', () => {
    expect(api.tenants.create).toHaveBeenCalledWith({ key: TENANT, name: 'Default Tenant' });
  });

  it('creates each demo user, keyed by its Firebase uid, with its role', () => {
    expect(api.users.sync).toHaveBeenCalledTimes(PERSONAS.length);
    expect(api.users.sync).toHaveBeenCalledWith({ key: 'rider1', first_name: 'New Rider' });
    expect(api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'admin1',
      role: 'admin',
      tenant: TENANT,
    });
    expect(api.roleAssignments.assign).toHaveBeenCalledTimes(PERSONAS.length);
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
    for (const create of [
      api.resourceAttributes.create,
      api.resources.create,
      api.resourceRoles.create,
      api.roles.create,
      api.tenants.create,
      api.conditionSets.create,
    ]) {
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

  it('updates each resource to its actions and attributes', () => {
    const order = RESOURCES.find((resource) => resource.key === 'Order');
    expect(api.resources.update).toHaveBeenCalledWith('Order', {
      actions: order?.actions,
      attributes: order?.attributes,
    });
  });

  it('updates the instance role and the condition sets', () => {
    expect(api.resourceRoles.update).toHaveBeenCalledWith('Order', 'Vendor', {
      name: 'Vendor',
      permissions: ['fulfill', 'read'],
    });
    expect(api.conditionSets.update).toHaveBeenCalledTimes(CONDITION_SETS.length);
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

  it('gives admin every permission but free delivery, which only the cost rule grants', () => {
    expect(ROLES.find((role) => role.key === 'admin')?.permissions).toEqual(
      permissions.filter((permission) => permission !== 'Order:create-with-free-delivery'),
    );
  });

  it('grants instance roles only actions Order declares', () => {
    for (const role of ORDER_ROLES) {
      for (const action of role.permissions ?? []) expect(actionsOf('Order')).toContain(action);
    }
  });

  it('builds each rule from declared sets, roles and permissions', () => {
    const sets = CONDITION_SETS.map((set) => set.key);
    const roles = ROLES.map((role) => role.key);
    for (const rule of CONDITION_SET_RULES) {
      expect(permissions).toContain(rule.permission);
      expect(sets).toContain(rule.resource_set);
      expect(rule.is_role === true ? roles : sets).toContain(rule.user_set);
    }
  });

  it('has a role for every demo user', () => {
    const roles = ROLES.map((role) => role.key);
    for (const persona of PERSONAS) expect(roles).toContain(persona.role);
  });
});
