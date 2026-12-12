import { type Checker, type User, isOperation, mayUser, OPERATIONS } from '@/lib/access';
import { describePermitError } from '@/lib/permit';

/** The body of `/api/getPermissions.json`: Permit's decision, or why there is none. */
export type PermissionBody =
  | { status: 'permitted' | 'not-permitted'; user: string; operation: string }
  | { problem: string };

function json(body: PermissionBody, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

/**
 * Answers whether `user` may take `operation` on blogs: 200 with `permitted` or `not-permitted`,
 * 400 for an operation the policy doesn't have, 502 when the PDP gives no answer.
 */
export async function permissionAnswer(
  permit: Checker,
  user: User,
  operation: string | null,
): Promise<Response> {
  if (!isOperation(operation)) {
    return json({ problem: `operation must be one of: ${OPERATIONS.join(', ')}` }, 400);
  }
  try {
    const permitted = await mayUser(permit, user.key, operation);
    const status = permitted ? 'permitted' : 'not-permitted';
    return json({ status, user: user.key, operation }, 200);
  } catch (error) {
    console.error(
      `Permit check failed for ${user.key} ${operation}: ${describePermitError(error)}`,
    );
    return json({ problem: 'the permission check failed: the PDP gave no answer' }, 502);
  }
}
