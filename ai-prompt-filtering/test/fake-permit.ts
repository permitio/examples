import type { IResource, IUser, Permit } from 'permitio';
import { vi } from 'vitest';
import {
  DEMO_USERS,
  granted,
  RATE_TYPES,
  type RateType,
  RESOURCE_TYPES,
  type ResourceType,
  type RoleKey,
  targetOf,
} from '#src/policy';

type Check = Parameters<Permit['bulkCheck']>[0][number];

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  (values as readonly unknown[]).includes(value);

/**
 * Answers a check the way a PDP running the example's policy would, from GRANTS and each user's
 * roles. Users Permit does not know are denied, as the PDP denies them. The policy's conditions
 * themselves are checked in write-policy.test.ts.
 */
export function answer(
  roles: ReadonlyMap<string, readonly RoleKey[]>,
  user: IUser | string,
  action: string,
  resource: IResource | string,
): boolean {
  if (typeof user !== 'string' || typeof resource === 'string')
    throw new Error('the example sends users as keys and resources as objects');
  if (action !== 'read' || !isOneOf<ResourceType>(RESOURCE_TYPES, resource.type)) return false;
  const rateType: unknown = resource.attributes?.['rateType'];
  if (rateType !== undefined && !isOneOf<RateType>(RATE_TYPES, rateType)) return false;
  const target = targetOf(resource.type, rateType);
  if (target === undefined) return false;
  return (roles.get(user) ?? []).some((role) => granted(role, target));
}

/** The test users with the roles setup gives them. */
export function demoRoles(): Map<string, RoleKey[]> {
  return new Map(DEMO_USERS.map((u) => [u.key, [u.role]]));
}

/** A stand-in for the Permit SDK's check and bulkCheck, with the policy applied. */
export function fakePermit(roles: ReadonlyMap<string, readonly RoleKey[]> = demoRoles()) {
  return {
    check: vi.fn<Permit['check']>(async (user, action, resource) =>
      answer(roles, user, action, resource),
    ),
    bulkCheck: vi.fn<Permit['bulkCheck']>(async (checks: Check[]) =>
      checks.map((c) => answer(roles, c.user, c.action, c.resource)),
    ),
  };
}
