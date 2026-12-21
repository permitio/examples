import type { Permit } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import {
  ADMIN,
  applyPolicy,
  describePermitError,
  EMPLOYEE,
  TODO_RESOURCE,
  TODO_TENANT,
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
    tenants: { create: vi.fn(async () => ({})), update: vi.fn(async () => ({})) },
  };
  return { api, permit: { api } as unknown as Permit };
}

function collect() {
  const lines: string[] = [];
  return { lines, log: (line: string) => lines.push(line) };
}

describe('the policy', () => {
  it('gives the todo resource the four CRUD actions', () => {
    expect(Object.keys(TODO_RESOURCE.actions)).toEqual(['create', 'read', 'update', 'delete']);
  });

  it('lets Admin do everything on to-dos', () => {
    expect(ADMIN.key).toBe('Admin');
    expect(ADMIN.permissions).toEqual(['todo:create', 'todo:read', 'todo:update', 'todo:delete']);
  });

  it('lets Employee read and update to-dos, but not create or delete them', () => {
    expect(EMPLOYEE.key).toBe('Employee');
    expect(EMPLOYEE.permissions).toEqual(['todo:read', 'todo:update']);
  });

  it('puts everything in todo-tenant', () => {
    expect(TODO_TENANT.key).toBe('todo-tenant');
  });
});

describe('applyPolicy', () => {
  it('creates the resource, then both roles, then the tenant', async () => {
    const { api, permit } = fakePermit();
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    expect(api.resources.create).toHaveBeenCalledWith(TODO_RESOURCE);
    expect(api.roles.create).toHaveBeenNthCalledWith(1, ADMIN);
    expect(api.roles.create).toHaveBeenNthCalledWith(2, EMPLOYEE);
    expect(api.tenants.create).toHaveBeenCalledWith(TODO_TENANT);
    expect(lines).toEqual([
      '  created resource todo',
      '  created role Admin',
      '  created role Employee',
      '  created tenant todo-tenant',
    ]);
  });

  it('updates what exists (409) back to the definition, so a re-run is safe', async () => {
    const { api, permit } = fakePermit();
    api.resources.create.mockRejectedValue(permitApiError(409));
    api.roles.create.mockRejectedValue(permitApiError(409));
    api.tenants.create.mockRejectedValue(permitApiError(409));
    const { lines, log } = collect();
    await applyPolicy(permit, log);
    const { key: _resource, ...resourceUpdate } = TODO_RESOURCE;
    const { key: _admin, ...adminUpdate } = ADMIN;
    const { key: _employee, ...employeeUpdate } = EMPLOYEE;
    const { key: _tenant, ...tenantUpdate } = TODO_TENANT;
    expect(api.resources.update).toHaveBeenCalledWith('todo', resourceUpdate);
    expect(api.roles.update).toHaveBeenNthCalledWith(1, 'Admin', adminUpdate);
    expect(api.roles.update).toHaveBeenNthCalledWith(2, 'Employee', employeeUpdate);
    expect(api.tenants.update).toHaveBeenCalledWith('todo-tenant', tenantUpdate);
    expect(lines).toEqual([
      '  updated resource todo',
      '  updated role Admin',
      '  updated role Employee',
      '  updated tenant todo-tenant',
    ]);
  });

  it('stops at the first other error, naming the object and Permit’s message', async () => {
    const { api, permit } = fakePermit();
    api.roles.create.mockRejectedValueOnce(permitApiError(422, 'Invalid permission todo:fly'));
    await expect(applyPolicy(permit, () => undefined)).rejects.toThrow(
      'role Admin: Invalid permission todo:fly',
    );
    expect(api.tenants.create).not.toHaveBeenCalled();
  });

  it('reports a failed update after a 409 with the object’s name', async () => {
    const { api, permit } = fakePermit();
    api.tenants.create.mockRejectedValueOnce(permitApiError(409));
    api.tenants.update.mockRejectedValueOnce(permitApiError(403, 'Forbidden'));
    await expect(applyPolicy(permit, () => undefined)).rejects.toThrow(
      'tenant todo-tenant: Forbidden',
    );
  });
});

describe('describePermitError', () => {
  it('prefers Permit’s message, then the error’s own, then the value', () => {
    expect(describePermitError(permitApiError(400, 'Bad key'))).toBe('Bad key');
    expect(describePermitError(new Error('socket hang up'))).toBe('socket hang up');
    expect(describePermitError('plain')).toBe('plain');
  });
});
