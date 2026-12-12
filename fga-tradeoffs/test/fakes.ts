import type { Enforcer } from '#src/checks';
import type { PermitApi } from '#src/sync';

/** One call the code made to the fake Permit API: `<api>.<method>` and its first argument. */
export interface ApiCall {
  method: string;
  arg: unknown;
}

export interface FakeApiState {
  tuples: { subject: string; relation: string; object: string }[];
  /** Instances by resource type. */
  instances: Record<string, { key: string }[]>;
  rules: { user_set: string; resource_set: string; permission: string }[];
}

/**
 * A stand-in for the Permit SDK's `permit.api`, covering the calls src/sync.ts makes. Lists answer
 * from `state`, a page of the requested size at a time; every call is recorded in `calls`.
 */
export function fakeApi(state: Partial<FakeApiState> = {}) {
  const calls: ApiCall[] = [];
  const full: FakeApiState = { tuples: [], instances: {}, rules: [], ...state };
  const record =
    (method: string, answer: (arg: never) => unknown = () => ({})) =>
    async (arg: never) => {
      calls.push({ method, arg });
      return answer(arg);
    };
  const page = <T>(items: T[], n: number, size: number) => items.slice((n - 1) * size, n * size);
  const api = {
    users: { sync: record('users.sync'), assignRole: record('users.assignRole') },
    resourceInstances: {
      list: record(
        'resourceInstances.list',
        (p: { resource: string; page: number; perPage: number }) =>
          page(full.instances[p.resource] ?? [], p.page, p.perPage),
      ),
      create: record('resourceInstances.create'),
      delete: record('resourceInstances.delete'),
    },
    relationshipTuples: {
      list: record('relationshipTuples.list', (p: { page: number; perPage: number }) =>
        page(full.tuples, p.page, p.perPage),
      ),
      create: record('relationshipTuples.create'),
      delete: record('relationshipTuples.delete'),
    },
    conditionSetRules: {
      list: record('conditionSetRules.list', () => full.rules),
      create: record('conditionSetRules.create'),
      delete: record('conditionSetRules.delete'),
    },
  } as unknown as PermitApi;
  const named = (method: string) => calls.filter((c) => c.method === method);
  return { api, calls, named };
}

/** A stand-in for the SDK's PDP calls, answering from the functions given. */
export function fakeEnforcer(answers: Partial<Enforcer>): Enforcer {
  const missing = (name: string) => () => Promise.reject(new Error(`unexpected ${name} call`));
  return {
    bulkCheck: answers.bulkCheck ?? missing('bulkCheck'),
    check: answers.check ?? missing('check'),
    getUserPermissions: answers.getUserPermissions ?? missing('getUserPermissions'),
  };
}
