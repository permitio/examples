import { Permit } from 'permitio';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSONAS, SEED_MEALS } from '#shared/demo';
import { RESOURCES, ROLE_PERMISSIONS, TENANTS } from '#setup/policy';
import { runSetup, SetupError, setupClient, type SetupClient } from '#setup/setup';
import { apiError } from '#test/fakes';

vi.mock('permitio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('permitio')>()),
  Permit: vi.fn(function Permit() {
    return { config: {} };
  }),
}));

/** The API methods setup calls, each resolving unless a test says otherwise. */
function fakeApi() {
  const ok = () => vi.fn(async (..._args: unknown[]): Promise<unknown> => ({}));
  const pair = () => ({ create: ok(), update: ok() });
  return {
    resources: pair(),
    roles: pair(),
    tenants: pair(),
    users: { sync: ok() },
    roleAssignments: { assign: ok() },
  };
}

type FakeApi = ReturnType<typeof fakeApi>;
const asClient = (api: FakeApi) => ({ api }) as unknown as SetupClient;
const creates = (api: FakeApi) => [
  api.resources.create,
  api.roles.create,
  api.tenants.create,
  api.users.sync,
  api.roleAssignments.assign,
];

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

  it('creates the four roles with their permissions, and the two city tenants', () => {
    expect(api.roles.create.mock.calls.map(([role]) => (role as { key: string }).key)).toEqual([
      'customer',
      'vendor',
      'rider',
      'admin',
    ]);
    expect(api.roles.create).toHaveBeenCalledWith({
      key: 'rider',
      name: 'Rider',
      permissions: ['Meal:read', 'Order:read', 'Order:deliver'],
    });
    expect(api.tenants.create).toHaveBeenCalledWith({ key: 'california', name: 'California' });
    expect(api.tenants.create).toHaveBeenCalledWith({ key: 'washington', name: 'Washington' });
  });

  it('creates every persona with its role in each city', () => {
    expect(api.users.sync).toHaveBeenCalledTimes(PERSONAS.length);
    expect(api.users.sync).toHaveBeenCalledWith({ key: 'customer1' });
    expect(api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'admin1',
      role: 'admin',
      tenant: 'washington',
    });
    expect(api.roleAssignments.assign).toHaveBeenCalledTimes(
      PERSONAS.flatMap((persona) => persona.roles).length,
    );
  });

  it('logs one line per object, saying what it did', () => {
    expect(lines).toContain('  created  resource Order');
    expect(lines).toContain('  synced   user rider2');
    expect(lines).toContain('  assigned role admin for admin1 in washington');
    expect(lines.filter((line) => line.startsWith('  '))).toHaveLength(
      creates(api).reduce((sum, create) => sum + create.mock.calls.length, 0),
    );
  });
});

describe('runSetup on an environment that has everything (a re-run)', () => {
  beforeEach(async () => {
    for (const create of creates(api)) create.mockRejectedValue(apiError(409));
    await runSetup(asClient(api), log);
  });

  it('updates each role to its permissions', () => {
    const admin = ROLE_PERMISSIONS.find((role) => role.key === 'admin');
    expect(api.roles.update).toHaveBeenCalledWith('admin', {
      name: 'Admin',
      permissions: admin?.permissions,
    });
  });

  it('updates resources and tenants', () => {
    expect(api.resources.update).toHaveBeenCalledWith('Order', {
      name: 'Order',
      actions: expect.objectContaining({ 'assign-rider': {} }),
    });
    expect(api.tenants.update).toHaveBeenCalledWith('washington', { name: 'Washington' });
  });

  it('reports what existed and what it updated', () => {
    expect(lines).toContain('  updated  role admin');
    expect(lines).toContain('  exists   user customer1');
    expect(lines).toContain('  exists   role admin for admin1 in california');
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
    expect(api.tenants.create).not.toHaveBeenCalled();
  });

  it('fails when an update after a 409 fails', async () => {
    api.tenants.create.mockRejectedValue(apiError(409));
    api.tenants.update.mockRejectedValue(apiError(403));

    await expect(runSetup(asClient(api), log)).rejects.toThrow('tenant california: ');
  });

  it('fails when a role assignment fails', async () => {
    api.roleAssignments.assign.mockRejectedValue(apiError(404));

    await expect(runSetup(asClient(api), log)).rejects.toThrow(
      'role customer for customer1 in california: ',
    );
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

  it('writes to NUXT_PERMIT_API_URL with the SDK log off', () => {
    setupClient({
      NUXT_PERMIT_TOKEN: 'test-api-key',
      NUXT_PERMIT_API_URL: 'http://host.docker.internal:8000',
    });

    expect(Permit).toHaveBeenCalledWith({
      token: 'test-api-key',
      apiUrl: 'http://host.docker.internal:8000',
      log: { level: 'silent' },
    });
  });

  it("defaults to Permit's cloud API", () => {
    setupClient({ NUXT_PERMIT_TOKEN: 'test-api-key', NUXT_PERMIT_API_URL: '' });

    expect(Permit).toHaveBeenCalledWith(
      expect.objectContaining({ apiUrl: 'https://api.permit.io' }),
    );
  });

  it('fails with a pointer to .env when there is no key', () => {
    expect(() => setupClient({})).toThrow('NUXT_PERMIT_TOKEN is not set.');
  });
});

describe('the policy', () => {
  const permissions = RESOURCES.flatMap((resource) =>
    Object.keys(resource.actions ?? {}).map((action) => `${resource.key}:${action}`),
  );
  const holders = (permission: string) =>
    ROLE_PERMISSIONS.filter((role) => role.permissions.includes(permission as never)).map(
      (role) => role.key,
    );

  it('grants roles only actions the resources declare', () => {
    for (const role of ROLE_PERMISSIONS) {
      for (const permission of role.permissions) expect(permissions).toContain(permission);
    }
  });

  it('gives each order action to the roles the blog post plans, plus admin', () => {
    expect(holders('Order:create')).toEqual(['customer', 'admin']);
    expect(holders('Order:fulfill')).toEqual(['vendor', 'admin']);
    expect(holders('Order:deliver')).toEqual(['rider', 'admin']);
    expect(holders('Order:assign-rider')).toEqual(['admin']);
    expect(holders('Order:read')).toEqual(['customer', 'vendor', 'rider', 'admin']);
  });

  it('declares a tenant for every city a persona or a meal uses', () => {
    const tenants = TENANTS.map((tenant) => tenant.key);
    for (const { tenant } of PERSONAS.flatMap((persona) => persona.roles)) {
      expect(tenants).toContain(tenant);
    }
    for (const meal of SEED_MEALS) expect(tenants).toContain(meal.city);
  });
});
