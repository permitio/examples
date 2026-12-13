import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import type { Profile } from '#shared/types';
import type { Store } from '#backend/database';
import { askPermit, type PermitClient } from '#backend/middleware/permissions/permit';

/** A user Permit has never seen gets this role, so a new Google sign-in can order food. */
export const FIRST_ROLE = 'customer';

/**
 * Runs after each sign-in: syncs the Firebase user to Permit (the Firebase user ID is the Permit
 * user key) and answers with their profile. A user with no role yet gets the customer role; the
 * roles of everyone else stay as they are in Permit.
 */
export const startSession =
  (permit: PermitClient, store: Store): RequestHandler =>
  async (_req, res) => {
    const { uid, email, name } = res.locals.user;
    await askPermit(`sync user ${uid}`, () =>
      permit.api.users.sync({ key: uid, first_name: name, ...(email ? { email } : {}) }),
    );
    const assigned = await askPermit(`read the roles of ${uid}`, () =>
      permit.api.users.getAssignedRoles({ user: uid, tenant: TENANT }),
    );
    // Only the roles in the tenant itself; Order#vendor roles on order instances don't count.
    let roles = assigned.filter((role) => !role.resource_instance).map((role) => role.role);
    if (roles.length === 0) {
      await askPermit(`assign the ${FIRST_ROLE} role to ${uid}`, () =>
        permit.api.roleAssignments.assign({ user: uid, role: FIRST_ROLE, tenant: TENANT }),
      );
      roles = [FIRST_ROLE];
    }
    const profile: Profile = { uid, name, roles, numberOfRides: store.read().rides[uid] ?? 0 };
    res.json({ success: true, data: profile });
  };
