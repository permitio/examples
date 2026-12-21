import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import { HttpError } from '#backend/errors';
import { orderOf, uidOf } from '#backend/locals';
import { isAllowed, type PermitClient } from '#backend/middleware/permissions/permit';

/**
 * Express middleware for fulfilling an order (ReBAC): asks Permit about this very order, by its
 * key, so only the user who holds `Order#Vendor` on it (or an admin) may fulfill it.
 */
export function checkFulfillingVendor(permit: PermitClient): RequestHandler {
  return async (_req, res, next) => {
    const order = orderOf(res);
    // Permit check: the order's key names the instance, and the vendor's instance role on it
    // grants `fulfill`.
    const canFulfill = await isAllowed(permit, { key: uidOf(res) }, 'fulfill', {
      type: 'Order',
      key: String(order.id),
      tenant: TENANT,
    });
    if (!canFulfill) {
      throw new HttpError(403, `Only the vendor of order ${order.id}'s meals may fulfill it.`);
    }
    next();
  };
}
