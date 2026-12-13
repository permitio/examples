import { defineEventHandler, readBody } from 'h3';
import type { ApiMessage } from '#shared/types';
import { permitWrite, permitWriteOnce } from '#server/utils/api';
import { permit } from '#server/utils/permit';
import { parseRoleChange } from '#server/utils/validate';

/**
 * Grants or revokes a role in a city (a Permit tenant), creating the user in Permit when needed.
 * This is the demo's user switcher, so it has no Permit check of its own; a real app would sync
 * users at sign-up and guard role changes.
 */
export default defineEventHandler(async (event): Promise<ApiMessage> => {
  const { city: tenant, user, role, isGrant } = parseRoleChange(await readBody<unknown>(event));

  // Permit write: creates the user if Permit does not know them yet.
  await permitWrite(`sync user ${user}`, () => permit.api.users.sync({ key: user }));

  if (isGrant) {
    await permitWriteOnce(
      `give ${user} the ${role} role in ${tenant}`,
      // Permit write: grants the role in this city only; a 409 means the user has it already.
      () => permit.api.roleAssignments.assign({ user, role, tenant }),
      409,
    );
    return { message: `Role ${role} granted to ${user} in ${tenant}` };
  }
  await permitWriteOnce(
    `take the ${role} role in ${tenant} from ${user}`,
    // Permit write: revokes the role in this city; a 404 means the user did not have it.
    () => permit.api.roleAssignments.unassign({ user, role, tenant }),
    404,
  );
  return { message: `Role ${role} revoked from ${user} in ${tenant}` };
});
