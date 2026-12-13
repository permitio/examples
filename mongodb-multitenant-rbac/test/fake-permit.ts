import type { IResource, IUser } from 'permitio';
import { vi } from 'vitest';
import { type Assignment, ModelError, PermitModel } from '#e2e/permit-model';

/** An error shaped like the SDK's API errors, with the HTTP status the real API would send. */
function apiError(err: unknown): unknown {
  if (!(err instanceof ModelError)) return err;
  return Object.assign(new Error(err.message), {
    response: { status: err.status, data: { detail: err.message } },
  });
}

function run<T>(fn: () => T): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (err) {
    return Promise.reject(apiError(err));
  }
}

const keyOf = (user: IUser | string) => (typeof user === 'string' ? user : user.key);

function resourceOf(resource: IResource | string): IResource {
  if (typeof resource !== 'string') return resource;
  const [type = '', key] = resource.split(':');
  return key === undefined ? { type } : { type, key };
}

/**
 * A stand-in for the app's Permit client (`#src/lib/permit`) over a PermitModel: the PDP checks and
 * the API writes the app makes. Each test file mocks the module with `fake.permit` and calls
 * `fake.reset()` between tests.
 */
export function createFake() {
  let model = new PermitModel();
  const permit = {
    check: vi.fn(async (user: IUser | string, action: string, resource: IResource | string) =>
      model.check(keyOf(user), action, resourceOf(resource)),
    ),
    bulkCheck: vi.fn(
      async (checks: { user: IUser | string; action: string; resource: IResource | string }[]) =>
        checks.map((c) => model.check(keyOf(c.user), c.action, resourceOf(c.resource))),
    ),
    getUserPermissions: vi.fn(async (user: IUser | string, tenants?: string[]) =>
      model.userPermissions(keyOf(user), tenants),
    ),
    api: {
      users: {
        sync: vi.fn((user: { key: string } & Record<string, unknown>) =>
          run(() => ({ user: { ...user, id: user.key }, created: model.syncUser(user) })),
        ),
        assignRole: vi.fn((assignment: Assignment) => run(() => model.assign(assignment))),
        getAssignedRoles: vi.fn(({ user, tenant }: { user: string; tenant?: string }) =>
          run(() => model.assignmentsOf(user, tenant)),
        ),
      },
      tenants: {
        create: vi.fn(({ key, name }: { key: string; name: string }) =>
          run(() => {
            model.createTenant(key, name);
            return { key, name };
          }),
        ),
        list: vi.fn(() => run(() => [...model.tenants].map(([key, name]) => ({ key, name })))),
      },
      resourceInstances: {
        create: vi.fn(
          ({ key, resource, tenant }: { key: string; resource: string; tenant: string }) =>
            run(() => {
              model.createInstance(resource, key, tenant);
              return { key, resource, tenant };
            }),
        ),
        list: vi.fn(({ tenant }: { tenant?: string } = {}) =>
          run(() =>
            [...model.instances]
              .filter(([, t]) => tenant === undefined || t === tenant)
              .map(([key, t]) => ({ key, tenant: t })),
          ),
        ),
        delete: vi.fn((instance: string) => run(() => model.deleteInstance(instance))),
      },
    },
  };
  return {
    permit,
    get model() {
      return model;
    },
    reset() {
      model = new PermitModel();
      vi.clearAllMocks();
    },
  };
}

export const fake = createFake();
