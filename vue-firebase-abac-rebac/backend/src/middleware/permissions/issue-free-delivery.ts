import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import { newOrderOf, uidOf } from '#backend/locals';
import { isAllowed, type PermitClient } from '#backend/middleware/permissions/permit';

/**
 * Express middleware for placing an order: waives the delivery fee when Permit allows the user
 * `create-with-free-delivery` on an order of this cost (ABAC). A deny is not an error: the customer
 * pays for delivery.
 */
export function issueFreeDelivery(permit: PermitClient): RequestHandler {
  return async (_req, res, next) => {
    const order = newOrderOf(res);
    // Permit check: the order's cost goes with the check, and the free_delivery_orders resource
    // set matches orders that cost 500 or more.
    const canHaveFreeDelivery = await isAllowed(permit, uidOf(res), 'create-with-free-delivery', {
      type: 'Order',
      tenant: TENANT,
      attributes: { cost: order.totalPrice },
    });
    if (canHaveFreeDelivery) {
      order.deliveryFee = 0;
      order.grandTotal = order.totalPrice;
    }
    next();
  };
}
