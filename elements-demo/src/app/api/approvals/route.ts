import { randomUUID } from 'node:crypto';
import { tenantOf, userInTenant } from '@/lib/elements-server';
import { badRequest, describeError, json } from '@/lib/http';
import { bearerToken } from '@/lib/oidc-server';
import { getPermit } from '@/lib/permit';
import { adminOf, isTenant } from '@/lib/personas';

/**
 * Prepares the approval of one operation, for the Operation Approval element. The approval is a
 * resource instance of its own, and the server names its reviewer, never the browser. The answer is
 * the element's `resourceInstanceKey`.
 */
export async function POST(request: Request): Promise<Response> {
  const tenant = await tenantOf(request);
  if (tenant === undefined || !isTenant(tenant)) return badRequest('Send {"tenant": "<key>"}');
  const user = await userInTenant(bearerToken(request), tenant);
  if (user instanceof Response) return user;
  const resourceInstanceKey = `delete-${randomUUID()}`;
  try {
    // Permit write: an admin of the tenant reviews this approval
    await getPermit().api.roleAssignments.assign({
      user: adminOf(tenant),
      role: '_Reviewer_',
      resource_instance: `document:${resourceInstanceKey}`,
      tenant,
    });
    return json({ resourceInstanceKey });
  } catch (error) {
    console.error(`[api/approvals] Permit took no reviewer: ${describeError(error)}`);
    return json({ error: 'Could not prepare the approval in Permit' }, 502);
  }
}
