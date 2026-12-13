import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import { forbidden } from '#backend/errors';
import { askPermit, type PermitClient } from '#backend/middleware/permissions/permit';

/**
 * Express middleware for the role-based (RBAC) checks: lets the request through only when the
 * signed-in user's role allows `action` on `resource`. A deny answers 403.
 */
export function checkPermission(
  permit: PermitClient,
  action: string,
  resource: string,
): RequestHandler {
  return async (_req, res, next) => {
    const { uid } = res.locals.user;
    const permitted = await askPermit(`check ${action} on ${resource}`, () =>
      permit.check(uid, action, { type: resource, tenant: TENANT }),
    );
    if (!permitted) throw forbidden(`You are not permitted to ${action} ${resource}.`);
    next();
  };
}
