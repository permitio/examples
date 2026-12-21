import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import type { Resource } from '#shared/types';
import { HttpError } from '#backend/errors';
import { uidOf } from '#backend/locals';
import { isAllowed, type PermitClient } from '#backend/middleware/permissions/permit';

/**
 * Express middleware for a route that only needs the user's role (RBAC): asks Permit whether the
 * signed-in user may do `action` on `resource`, and answers 403 if not.
 */
export function checkPermission(
  permit: PermitClient,
  action: string,
  resource: Resource,
): RequestHandler {
  return async (_req, res, next) => {
    // Permit check: may this user do `action` on `resource`, given their role in the tenant?
    if (!(await isAllowed(permit, uidOf(res), action, { type: resource, tenant: TENANT }))) {
      throw new HttpError(403, 'You are not permitted to perform this action.');
    }
    next();
  };
}
