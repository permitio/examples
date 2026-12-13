import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import { askPermit, type PermitClient } from '#backend/middleware/permissions/permit';

/**
 * ABAC: Express middleware that makes a new order's delivery free when Permit allows the customer
 * `create-with-free-delivery` on an Order with this `cost`. The policy allows it from 500 (the
 * "Free delivery orders" resource set). A deny is not an error: the order keeps its delivery fee.
 */
export function issueFreeDelivery(permit: PermitClient): RequestHandler {
  return async (_req, res, next) => {
    // Set by verifyIdToken.
    const { uid } = res.locals.user;
    // Set by prepareOrder.
    const order = res.locals.newOrder;

    const canHaveFreeDelivery = await askPermit('check free delivery', () =>
      permit.check(uid, 'create-with-free-delivery', {
        type: 'Order',
        tenant: TENANT,
        attributes: { cost: order.totalPrice },
      }),
    );

    if (canHaveFreeDelivery) {
      order.deliveryFee = 0;
      order.grandTotal = order.totalPrice;
    }
    next();
  };
}
