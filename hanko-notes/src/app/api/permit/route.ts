import { NextResponse, type NextRequest } from 'next/server';
import { errorResponse, requireUser } from '@/lib/api';
import { ConfigError } from '@/lib/config';
import { describePermitError, getPermit, permitStatus } from '@/lib/permit';
import { DEFAULT_ROLE, TENANT } from '@/lib/policy-keys';

/**
 * Syncs the signed-in Hanko user to Permit, so the PDP can match them to a role. The login page
 * calls it when Hanko's sign-in flow completes. A user Permit already knows keeps their roles (an
 * admin stays an admin); a new user is created with the `user` role in the default tenant.
 */
export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if ('response' in auth) return auth.response;
  const { id, email } = auth.user;
  let permit;
  try {
    permit = getPermit();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    return errorResponse(503, 'ConfigError', error.message);
  }
  try {
    // Permit API: users.get answers 404 for a user Permit doesn't know yet.
    await permit.api.users.get(id);
    return NextResponse.json({ key: id, created: false });
  } catch (error) {
    if (permitStatus(error) !== 404) return syncFailed(error);
  }
  try {
    // Permit API: users.sync creates the user; roleAssignments.assign gives them the role.
    await permit.api.users.sync({ key: id, ...(email === undefined ? {} : { email }) });
    await permit.api.roleAssignments.assign({ user: id, role: DEFAULT_ROLE, tenant: TENANT });
  } catch (error) {
    return syncFailed(error);
  }
  return NextResponse.json({ key: id, created: true }, { status: 201 });
}

function syncFailed(error: unknown) {
  const reason = describePermitError(error);
  console.error('Syncing the user to Permit failed:', reason);
  return errorResponse(502, 'PermitSyncFailed', `Could not sync you to Permit: ${reason}`);
}
