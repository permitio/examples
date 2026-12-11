import type { Request, RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import { HttpError } from '#server/errors';
import type { PermitClient } from '#server/permit';
import { parseUserKey } from '#server/validate';

/**
 * Who is asking. The app has no sign-in: the sidebar's user switcher sends the current user as the
 * `user` header. In a real app, take the user from your session instead.
 */
export function callerOf(req: Request): string {
  return parseUserKey(req.header('user'));
}

/** Asks Permit; a failed call (PDP down, bad key) becomes a 502 that says what was asked. */
export async function isAllowed(
  permit: PermitClient,
  user: string,
  action: string,
  resource: string,
): Promise<boolean> {
  try {
    // Permit check: may this user do `action` on `resource`, given their role in the tenant?
    return await permit.check(user, action, { type: resource, tenant: TENANT });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Permit could not check ${action} on ${resource} for ${user}: ${reason}`);
    throw new HttpError(502, `Permit could not check ${action} on ${resource}.`);
  }
}

/**
 * Express middleware that lets the request through only when Permit allows the caller `action` on
 * `resource`. A deny answers 403 before the route's handler runs.
 */
export function checkPermission(
  permit: PermitClient,
  action: string,
  resource: string,
): RequestHandler {
  return async (req, _res, next) => {
    const user = callerOf(req);
    if (!(await isAllowed(permit, user, action, resource))) {
      throw new HttpError(403, 'You are not permitted to perform this action.');
    }
    next();
  };
}
