import type { Permit } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import {
  applyPolicy,
  CREATOR_PERMISSIONS,
  AUTHENTICATED,
  POLLS_BY_OTHERS,
  POLLS_RESOURCE,
  VOTE_RULE,
} from '#scripts/policy';

/** An error shaped like the Permit SDK's failed API calls. */
function permitApiError(status: number, message = `HTTP ${status}`) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: { message } },
  });
}

function fakePermit() {
  const api = {
    resources: { create: vi.fn(async () => ({})), update: vi.fn(async () => ({})) },
    roles: { create: vi.fn(async () => ({})), update: vi.fn(async () => ({})) },
    conditionSets: { create: vi.fn(async () => ({})), update: vi.fn(async () => ({})) },
    conditionSetRules: { create: vi.fn(async () => ({})) },
  };
  return { api, permit: { api } as unknown as Permit };
}

function collect() {
  const lines: string[] = [];
  return { lines, log: (line: string) => lines.push(line) };
}

describe('the policy', () => {
  it('lets the creator role read, update and delete its poll, but not vote on it', () => {
    expect(POLLS_RESOURCE.roles).toEqual({
      creator: {
        name: 'Creator',
        description: 'Created this poll',
        permissions: CREATOR_PERMISSIONS,
      },
    });
    expect(CREATOR_PERMISSIONS).toEqual(['read', 'update', 'delete']);
  });

  it('lets every signed-up user read and create polls', () => {
    expect(AUTHENTICATED.permissions).toEqual(['polls:read', 'polls:create']);
  });

  it('lets them vote only on polls whose createdBy is not the user in the check', () => {
    expect(POLLS_BY_OTHERS.conditions).toEqual({
      allOf: [{ allOf: [{ 'resource.createdBy': { 'not-equals': { ref: 'user.key' } } }] }],
    });
    expect(VOTE_RULE).toEqual({
      user_set: 'authenticated',
      is_role: true,
      permission: 'polls:vote',
      resource_set: 'polls_by_others',
    });
  });

  it('declares every action the app checks', () => {
    expect(Object.keys(POLLS_RESOURCE.actions).toSorted()).toEqual([
      'create',
      'delete',
      'read',
      'update',
      'vote',
    ]);
  });
});

describe('applyPolicy', () => {
  it('creates the resource, the role, the resource set and the vote rule, in that order', async () => {
    const { api, permit } = fakePermit();
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    expect(api.resources.create).toHaveBeenCalledWith(POLLS_RESOURCE);
    expect(api.roles.create).toHaveBeenCalledWith(AUTHENTICATED);
    expect(api.conditionSets.create).toHaveBeenCalledWith(POLLS_BY_OTHERS);
    expect(api.conditionSetRules.create).toHaveBeenCalledWith(VOTE_RULE);
    expect(lines).toEqual([
      '  created resource polls',
      '  created role authenticated',
      '  created resource set polls_by_others',
      '  granted authenticated may polls:vote on polls_by_others',
    ]);
  });

  it('updates what already exists, so a second run sets the same policy', async () => {
    const { api, permit } = fakePermit();
    api.resources.create.mockRejectedValueOnce(permitApiError(409));
    api.roles.create.mockRejectedValueOnce(permitApiError(409));
    api.conditionSets.create.mockRejectedValueOnce(permitApiError(409));
    api.conditionSetRules.create.mockRejectedValueOnce(permitApiError(409));
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    const { key: _resourceKey, ...resource } = POLLS_RESOURCE;
    expect(api.resources.update).toHaveBeenCalledWith('polls', resource);
    const { key: _roleKey, ...role } = AUTHENTICATED;
    expect(api.roles.update).toHaveBeenCalledWith('authenticated', role);
    expect(api.conditionSets.update).toHaveBeenCalledWith('polls_by_others', {
      name: POLLS_BY_OTHERS.name,
      description: POLLS_BY_OTHERS.description,
      conditions: POLLS_BY_OTHERS.conditions,
    });
    expect(lines).toEqual([
      '  updated resource polls',
      '  updated role authenticated',
      '  updated resource set polls_by_others',
      '  already granted authenticated may polls:vote on polls_by_others',
    ]);
  });

  it('stops with the object and Permit message on any other error', async () => {
    const { api, permit } = fakePermit();
    api.resources.create.mockRejectedValueOnce(permitApiError(401, 'invalid API key'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow(
      'resource polls: invalid API key',
    );
    expect(api.roles.create).not.toHaveBeenCalled();
  });

  it('stops when an update after a 409 fails', async () => {
    const { api, permit } = fakePermit();
    api.roles.create.mockRejectedValueOnce(permitApiError(409));
    api.roles.update.mockRejectedValueOnce(permitApiError(422, 'unknown action'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow(
      'role authenticated: unknown action',
    );
    expect(api.conditionSets.create).not.toHaveBeenCalled();
  });

  it('stops when the vote rule fails for another reason than a 409', async () => {
    const { api, permit } = fakePermit();
    api.conditionSetRules.create.mockRejectedValueOnce(permitApiError(404, 'no such set'));
    await expect(applyPolicy(permit, collect().log)).rejects.toThrow(
      'authenticated may polls:vote on polls_by_others: no such set',
    );
  });
});
