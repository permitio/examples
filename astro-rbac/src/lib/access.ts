/**
 * The app's one question to Permit: may the signed-in user take this operation on blogs? The API
 * route (`/api/getPermissions.json`) asks it for `update` and `delete`, and the middleware asks it
 * for `read` before rendering a page.
 */
import type { Permit } from 'permitio';
import { RESOURCE, TENANT } from '@/lib/config';
import user from '@/utils/user.json';

export const OPERATIONS = ['read', 'update', 'delete'] as const;
export type Operation = (typeof OPERATIONS)[number];

export interface User {
  key: string;
  email: string;
}

/** The check API needs only `check`, so tests can pass a stand-in. */
export type Checker = Pick<Permit, 'check'>;

/**
 * The user the app acts as. The example has no sign-in: like the blog post, it reads the user from
 * `src/utils/user.json`. A real app takes the key from its session, never from the request.
 */
export function currentUser(): User {
  if (typeof user.key !== 'string' || user.key === '') {
    throw new Error('src/utils/user.json has no "key": set it to the key of a user in Permit.');
  }
  return { key: user.key, email: user.email };
}

export function isOperation(value: unknown): value is Operation {
  return OPERATIONS.some((operation) => operation === value);
}

/** Asks the PDP whether `userKey` may take `operation` on blogs in the blog tenant. */
export async function mayUser(
  permit: Checker,
  userKey: string,
  operation: Operation,
): Promise<boolean> {
  // Permit check: the user, the action and the resource type with its tenant.
  return permit.check(userKey, operation, { type: RESOURCE, tenant: TENANT });
}
