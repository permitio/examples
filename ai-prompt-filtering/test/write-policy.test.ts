import { PermitApiError, type RoleAssignmentRead } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import { RESOURCE_SETS, ROLES } from '#src/policy';
import {
  describeError,
  type PolicyApi,
  resourceSetPayload,
  resourceSetRules,
  rolePermissions,
  writePolicy,
} from '#src/write-policy';

/** The error the SDK throws for a non-2xx answer from Permit's API. */
function apiError(status: number, data: unknown = { detail: 'error' }) {
  const axiosError = {
    isAxiosError: true,
    message: `Request failed with status code ${status}`,
    response: { status, data },
  };
  return new PermitApiError(
    'Request failed',
    axiosError as unknown as ConstructorParameters<typeof PermitApiError>[1],
  );
}

interface Existing {
  /** Each create answers 409, as Permit does for an object that exists. */
  everything?: boolean;
  roles?: Record<string, string[]>;
}

/** A Permit API that answers as an empty environment, or one where everything exists. */
function fakeApi({ everything = false, roles = {} }: Existing = {}) {
  const create = () =>
    vi.fn(async (..._args: unknown[]) => {
      if (everything) throw apiError(409);
      return {};
    });
  const ok = () => vi.fn(async (..._args: unknown[]) => ({}));
  const api = {
    resources: { create: create(), update: ok() },
    roles: { create: create(), update: ok() },
    conditionSets: { create: create(), update: ok() },
    conditionSetRules: { create: create() },
    users: { sync: vi.fn(async (user: { key: string }) => ({ user, created: !everything })) },
    roleAssignments: {
      list: vi.fn(async ({ user }: { user: string; tenant: string }) =>
        (roles[user] ?? []).map(
          (role) => ({ user, role, tenant: 'default' }) as RoleAssignmentRead,
        ),
      ),
      assign: create(),
      unassign: vi.fn(async (..._args: unknown[]) => {}),
    },
  };
  return { api, policyApi: api as unknown as PolicyApi };
}

const calls = (fn: { mock: { calls: unknown[][] } }) => fn.mock.calls.map((c) => c[0]);

describe('the policy payloads', () => {
  it('matches each rate type in its own resource set on HotelType', () => {
    expect(RESOURCE_SETS.map(resourceSetPayload)).toEqual(
      [
        ['iata_rates', 'IATA rates', 'IATA'],
        ['premium_rates', 'Premium rates', 'premium'],
        ['public_rates', 'Public rates', 'public'],
      ].map(([key, name, rateType]) => ({
        key,
        name,
        type: 'resourceset',
        resource_id: 'HotelType',
        conditions: { allOf: [{ allOf: [{ 'resource.rateType': { equals: rateType } }] }] },
      })),
    );
  });

  it('grants whole resource types through role permissions', () => {
    expect(Object.fromEntries(ROLES.map((r) => [r.key, rolePermissions(r.key)]))).toEqual({
      iata_agent: [],
      premium_user: [],
      ai_advisor: ['FinancialAdvice:read'],
      viewer: ['FinancialData:read'],
    });
  });

  it('grants resource sets through role rules: the tutorial grid', () => {
    const rules = resourceSetRules().map((r) => `${r.user_set} ${r.permission} ${r.resource_set}`);
    expect(rules.sort()).toEqual(
      [
        'iata_agent HotelType:read iata_rates',
        'iata_agent HotelType:read public_rates',
        'premium_user HotelType:read premium_rates',
        'premium_user HotelType:read public_rates',
        'viewer HotelType:read public_rates',
      ].sort(),
    );
    expect(resourceSetRules().every((r) => r.is_role === true)).toBe(true);
  });
});

describe('writePolicy', () => {
  it('creates everything in an empty environment', async () => {
    const { api, policyApi } = fakeApi();
    const log = vi.fn();
    await writePolicy(policyApi, log);

    expect(calls(api.resources.create)).toEqual([
      {
        key: 'HotelType',
        name: 'Hotel rate',
        actions: { read: {} },
        attributes: { rateType: { type: 'string', description: expect.any(String) } },
      },
      { key: 'FinancialData', name: 'Financial data', actions: { read: {} } },
      { key: 'FinancialAdvice', name: 'Financial advice', actions: { read: {} } },
    ]);
    expect(api.roles.create).toHaveBeenCalledWith({
      key: 'viewer',
      name: 'Viewer',
      description: 'Sees public data',
      permissions: ['FinancialData:read'],
    });
    expect(calls(api.conditionSets.create)).toEqual(RESOURCE_SETS.map(resourceSetPayload));
    expect(calls(api.conditionSetRules.create)).toEqual(resourceSetRules());
    expect(calls(api.users.sync)).toEqual([
      { key: 'iata_agent_1' },
      { key: 'premium_user_001' },
      { key: 'regular_user_1' },
      { key: 'regular_user_2' },
    ]);
    expect(calls(api.roleAssignments.assign)).toEqual([
      { user: 'iata_agent_1', role: 'iata_agent', tenant: 'default' },
      { user: 'premium_user_001', role: 'premium_user', tenant: 'default' },
      { user: 'regular_user_1', role: 'viewer', tenant: 'default' },
      { user: 'regular_user_2', role: 'viewer', tenant: 'default' },
    ]);
    expect(api.resources.update).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('created  resource HotelType');
    expect(log).toHaveBeenCalledWith('created  grant viewer HotelType:read on public_rates');
    expect(log).toHaveBeenLastCalledWith('created  role viewer for regular_user_2');
  });

  it('updates what exists, so a second run leaves the same policy', async () => {
    const roles = {
      iata_agent_1: ['iata_agent'],
      premium_user_001: ['premium_user'],
      regular_user_1: ['viewer'],
      regular_user_2: ['viewer'],
    };
    const { api, policyApi } = fakeApi({ everything: true, roles });
    const log = vi.fn();
    await writePolicy(policyApi, log);

    expect(api.resources.update).toHaveBeenCalledWith('HotelType', {
      name: 'Hotel rate',
      actions: { read: {} },
      attributes: { rateType: { type: 'string', description: expect.any(String) } },
    });
    expect(api.roles.update).toHaveBeenCalledWith('ai_advisor', {
      name: 'AI advisor',
      description: 'Receives AI-generated financial advice',
      permissions: ['FinancialAdvice:read'],
    });
    expect(api.conditionSets.update).toHaveBeenCalledWith('iata_rates', {
      name: 'IATA rates',
      conditions: { allOf: [{ allOf: [{ 'resource.rateType': { equals: 'IATA' } }] }] },
    });
    expect(api.roleAssignments.assign).not.toHaveBeenCalled();
    expect(api.roleAssignments.unassign).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('updated  role viewer');
    expect(log).toHaveBeenCalledWith('exists   grant iata_agent HotelType:read on iata_rates');
    expect(log).toHaveBeenCalledWith('synced   user regular_user_1');
    expect(log).toHaveBeenLastCalledWith('exists   role viewer for regular_user_2');
  });

  it('takes back a role given by hand, as in the tutorial’s last step', async () => {
    const { api, policyApi } = fakeApi({ roles: { regular_user_2: ['viewer', 'ai_advisor'] } });
    const log = vi.fn();
    await writePolicy(policyApi, log);
    expect(calls(api.roleAssignments.unassign)).toEqual([
      { user: 'regular_user_2', role: 'ai_advisor', tenant: 'default' },
    ]);
    expect(api.roleAssignments.assign).not.toHaveBeenCalledWith(
      expect.objectContaining({ user: 'regular_user_2' }),
    );
    expect(log).toHaveBeenCalledWith('removed  role ai_advisor from regular_user_2');
  });

  it('stops at the first failed write and says what it was writing', async () => {
    const { api, policyApi } = fakeApi();
    api.roles.create.mockRejectedValueOnce(apiError(422, { message: 'invalid permission' }));
    await expect(writePolicy(policyApi, vi.fn())).rejects.toThrow(
      'role iata_agent: Request failed (HTTP 422) {"message":"invalid permission"}',
    );
    expect(api.conditionSets.create).not.toHaveBeenCalled();
  });

  it('labels a failed update after a 409', async () => {
    const { api, policyApi } = fakeApi({ everything: true });
    api.resources.update.mockRejectedValueOnce(apiError(403));
    await expect(writePolicy(policyApi, vi.fn())).rejects.toThrow(
      'resource HotelType: Request failed (HTTP 403)',
    );
  });

  it('labels a failed read too', async () => {
    const { api, policyApi } = fakeApi();
    api.roleAssignments.list.mockRejectedValueOnce(
      new Error('getaddrinfo ENOTFOUND api.permit.io'),
    );
    await expect(writePolicy(policyApi, vi.fn())).rejects.toThrow(
      'list roles of iata_agent_1: getaddrinfo ENOTFOUND api.permit.io',
    );
  });
});

describe('describeError', () => {
  it('describes a value that is not an Error', () => {
    expect(describeError('plain')).toBe('plain');
  });

  it('keeps the message of an error without a response', () => {
    expect(describeError(new Error('Missing PERMIT_API_KEY'))).toBe('Missing PERMIT_API_KEY');
  });

  it('cuts a long response body', () => {
    expect(describeError(apiError(500, 'x'.repeat(900))).length).toBeLessThan(540);
  });
});
