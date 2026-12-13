import type { Request, RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import type { Resource } from '#shared/types';
import { HttpError } from '#backend/errors';
import type { PermitClient } from '#backend/permit';
import { parseUserKey } from '#backend/validate';

/**
 * Who is asking. The demo has no sign-in: each page of the Vue app sends its user as the `user`
 * header. In a real app, take the user from your session instead.
 */
export function callerOf(req: Request): string {
  return parseUserKey(req.header('user'));
}

export interface Permission {
  action: string;
  resource: Resource;
}

/** The order actions, each a route of its own: `POST /order/:id/<action>`. */
const ORDER_ACTION = /^\/order\/[^/]+\/(fulfill|assign-rider|deliver)$/;

/**
 * The action and resource an API request asks for, read from its method and path, or `undefined`
 * for a path that is not an API route (the server answers it 404).
 */
export function permissionFor(method: string, path: string): Permission | undefined {
  if (path === '/meals') {
    if (method === 'GET') return { action: 'read', resource: 'Meal' };
    if (method === 'POST') return { action: 'create', resource: 'Meal' };
  }
  if (/^\/meal\/[^/]+$/.test(path) && method === 'DELETE') {
    return { action: 'delete', resource: 'Meal' };
  }
  if (path === '/orders') {
    if (method === 'GET') return { action: 'read', resource: 'Order' };
    if (method === 'POST') return { action: 'create', resource: 'Order' };
  }
  const orderAction = ORDER_ACTION.exec(path)?.[1];
  if (orderAction !== undefined && method === 'POST') {
    return { action: orderAction, resource: 'Order' };
  }
  return undefined;
}

/** Asks Permit; a failed call (PDP down, bad key) becomes a 502 that says what was asked. */
async function isAllowed(permit: PermitClient, user: string, { action, resource }: Permission) {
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
 * One Express middleware for every API route: it reads the user from the `user` header and the
 * action and resource from the request, and lets the request through only when Permit allows it. A
 * deny answers 403 before the route's handler runs.
 */
export function checkPermissions(permit: PermitClient): RequestHandler {
  return async (req, _res, next) => {
    const permission = permissionFor(req.method, req.path);
    if (permission === undefined) {
      next();
      return;
    }
    const user = callerOf(req);
    if (!(await isAllowed(permit, user, permission))) {
      throw new HttpError(403, 'You are not permitted to perform this action.');
    }
    next();
  };
}
