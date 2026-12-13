import { vi } from 'vitest';
import { ModelError, PermitModel } from '#e2e/permit-model';
import type { AppPermit } from '#src/permit';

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

/** A stand-in for the app's Permit client over a PermitModel, with every call a `vi.fn`. */
export function createFakePermit(model = new PermitModel()) {
  const permit = {
    check: vi.fn(async (user: string, action: string, resource: { type: string; tenant: string }) =>
      model.check(user, action, resource),
    ),
    getUserPermissions: vi.fn(async (user: string) => model.userPermissions(user)),
    api: {
      users: {
        sync: vi.fn((user: { key: string; email: string }) => run(() => model.syncUser(user))),
        assignRole: vi.fn((a: { user: string; role: string; tenant: string }) =>
          run(() => model.assign(a)),
        ),
      },
      tenants: {
        create: vi.fn((t: { key: string; name: string }) =>
          run(() => model.createTenant(t.key, t.name)),
        ),
        update: vi.fn((key: string, t: { name: string }) =>
          run(() => model.updateTenant(key, t.name)),
        ),
        delete: vi.fn((key: string) => run(() => model.deleteTenant(key))),
      },
    },
  } satisfies AppPermit;
  return { permit, model };
}
