import type {
  IResource,
  IUser,
  ResourceCreate,
  ResourceUpdate,
  RoleAssignmentCreate,
  RoleCreate,
  RoleUpdate,
  TenantCreate,
  TenantUpdate,
  UserCreate,
} from 'permitio';
import { vi, type Mock } from 'vitest';

/**
 * A stand-in for the `Permit` client, the boundary every test mocks. A test file swaps it in with:
 *
 *     vi.mock('permitio', async (importOriginal) =>
 *       (await import('#test/fake-permit')).withFakePermit(await importOriginal()),
 *     );
 *
 * The rest of the SDK, its error classes included, stays real.
 */

type Write<A extends unknown[]> = Mock<(...args: A) => Promise<unknown>>;

export const fake = {
  check:
    vi.fn<
      (user: string | IUser, action: string, resource: string | IResource) => Promise<boolean>
    >(),
  api: {
    tenants: {
      create: vi.fn() as Write<[TenantCreate]>,
      update: vi.fn() as Write<[string, TenantUpdate]>,
    },
    resources: {
      create: vi.fn() as Write<[ResourceCreate]>,
      update: vi.fn() as Write<[string, ResourceUpdate]>,
    },
    roles: {
      create: vi.fn() as Write<[RoleCreate]>,
      update: vi.fn() as Write<[string, RoleUpdate]>,
    },
    users: {
      sync: vi.fn() as Write<[UserCreate]>,
      assignRole: vi.fn() as Write<[RoleAssignmentCreate]>,
    },
  },
};

const writes: Write<never[]>[] = [
  fake.api.tenants.create,
  fake.api.tenants.update,
  fake.api.resources.create,
  fake.api.resources.update,
  fake.api.roles.create,
  fake.api.roles.update,
  fake.api.users.sync,
  fake.api.users.assignRole,
];

/** Replaces `Permit` in the real module with a constructor that returns {@link fake}. */
export function withFakePermit<T extends object>(actual: T): T {
  // A function, not an arrow: `new Permit()` needs a constructor, and returning an object from
  // one makes `new` return that object.
  return {
    ...actual,
    Permit: vi.fn(function FakePermit() {
      return fake;
    }),
  };
}

/** Forgets every call and answer: writes succeed and every check is denied. */
export function resetFake(): void {
  fake.check.mockReset().mockResolvedValue(false);
  for (const write of writes) write.mockReset().mockResolvedValue({});
}
