import { PermitApiError } from 'permitio';

type AxiosErrorLike = ConstructorParameters<typeof PermitApiError>[1];

/** The error the SDK throws when Permit's REST API answers `status`. */
export function apiError(status: number, data: unknown = { message: 'from Permit' }) {
  const message = `Request failed with status code ${status}`;
  const original = { isAxiosError: true, message, response: { status, data } };
  return new PermitApiError(message, original as unknown as AxiosErrorLike);
}

interface Assignment {
  user: string;
  role: string;
  tenant: string;
}

interface StoredUser {
  key: string;
  email?: string;
  first_name?: string;
  last_name?: string;
}

/**
 * An in-memory stand-in for the parts of the SDK's `permit.api` this example uses. Like Permit, it
 * answers 409 to creating something that exists. `log` records every write.
 */
export function fakePermitApi() {
  const resources = new Map<string, Record<string, unknown>>();
  const roles = new Map<string, Record<string, unknown>>();
  const users = new Map<string, StoredUser>();
  let assignments: Assignment[] = [];
  const log: string[] = [];
  const failures = new Map<string, Error>();

  const write = (label: string) => {
    const failure = failures.get(label);
    if (failure !== undefined) throw failure;
    log.push(label);
  };

  const api = {
    resources: {
      create: async (data: { key: string }) => {
        if (resources.has(data.key)) throw apiError(409);
        write(`create resource ${data.key}`);
        resources.set(data.key, data);
      },
      update: async (key: string, data: Record<string, unknown>) => {
        write(`update resource ${key}`);
        resources.set(key, { key, ...data });
      },
    },
    roles: {
      create: async (data: { key: string }) => {
        if (roles.has(data.key)) throw apiError(409);
        write(`create role ${data.key}`);
        roles.set(data.key, data);
      },
      update: async (key: string, data: Record<string, unknown>) => {
        write(`update role ${key}`);
        roles.set(key, { key, ...data });
      },
    },
    users: {
      sync: async (user: StoredUser) => {
        write(`sync user ${user.key}`);
        users.set(user.key, user);
      },
      list: async () => ({
        data: [...users.values()].map((user) => ({
          ...user,
          roles: assignments
            .filter((a) => a.user === user.key)
            .map(({ role, tenant }) => ({ role, tenant })),
        })),
      }),
    },
    roleAssignments: {
      list: async ({ user, tenant }: { user: string; tenant: string }) =>
        assignments.filter((a) => a.user === user && a.tenant === tenant),
      assign: async (a: Assignment) => {
        if (assignments.some((b) => b.user === a.user && b.role === a.role)) throw apiError(409);
        write(`assign ${a.role} to ${a.user}`);
        assignments.push(a);
      },
      unassign: async (a: Assignment) => {
        write(`unassign ${a.role} from ${a.user}`);
        assignments = assignments.filter((b) => !(b.user === a.user && b.role === a.role));
      },
    },
  };

  return {
    api,
    log,
    resources,
    roles,
    users,
    assignments: () => assignments,
    /** Seeds what an environment has before setup runs. */
    seed: {
      role: (key: string) => roles.set(key, { key, permissions: [] }),
      user: (user: StoredUser) => users.set(user.key, user),
      assignment: (a: Assignment) => assignments.push(a),
    },
    /** Makes one write (as `log` names it) fail with `error`. */
    failOn: (label: string, error: Error) => failures.set(label, error),
  };
}

export type FakePermit = ReturnType<typeof fakePermitApi>;
