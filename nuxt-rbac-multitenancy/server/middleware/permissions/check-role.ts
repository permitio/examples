import { createError, defineEventHandler, getRequestURL } from 'h3';
import { callerOf, isAllowed } from '#server/utils/api';

interface Permission {
  method: 'GET' | 'POST' | 'DELETE';
  path: RegExp;
  resource: 'Meal' | 'Order';
  action: string;
}

/**
 * The action on which resource each meal and order route performs. A route under `/meal` or
 * `/order` that is missing here is refused, so a new route cannot skip the check by accident.
 */
export const PERMISSIONS: readonly Permission[] = [
  { method: 'GET', path: /^\/meals$/, resource: 'Meal', action: 'read' },
  { method: 'POST', path: /^\/meals$/, resource: 'Meal', action: 'create' },
  { method: 'DELETE', path: /^\/meal\/[^/]+$/, resource: 'Meal', action: 'delete' },
  { method: 'GET', path: /^\/orders$/, resource: 'Order', action: 'read' },
  { method: 'POST', path: /^\/orders$/, resource: 'Order', action: 'create' },
  { method: 'POST', path: /^\/order\/[^/]+\/fulfill$/, resource: 'Order', action: 'fulfill' },
  {
    method: 'POST',
    path: /^\/order\/[^/]+\/assign-rider$/,
    resource: 'Order',
    action: 'assign-rider',
  },
  { method: 'POST', path: /^\/order\/[^/]+\/deliver$/, resource: 'Order', action: 'deliver' },
];

const PROTECTED = /^\/(?:meals?|orders?)(?:\/|$)/;

/** The permission a request needs, `null` for a route this middleware leaves alone. */
export function permissionFor(method: string, path: string): Permission | null {
  if (!PROTECTED.test(path)) return null;
  const permission = PERMISSIONS.find((p) => p.method === method && p.path.test(path));
  if (permission === undefined) {
    throw createError({ statusCode: 404, message: `No route for ${method} ${path}` });
  }
  return permission;
}

/**
 * Asks Permit, before any meal or order route runs, whether the caller's role in their city allows
 * the route's action. A deny answers 403 and the route never runs.
 */
export default defineEventHandler(async (event) => {
  const permission = permissionFor(event.method, getRequestURL(event).pathname);
  if (permission === null) return;

  const caller = callerOf(event);
  const { action, resource } = permission;
  // Permit check: does the caller hold a role in this city (tenant) that may do this action (RBAC)?
  if (!(await isAllowed(caller.user, action, resource, caller.tenant))) {
    throw createError({ statusCode: 403, message: 'You are not permitted to perform this action' });
  }
  event.context.caller = caller;
});
