import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import { forbidden } from '#backend/errors';
import type { Store } from '#backend/database';
import { askPermit, type PermitClient } from '#backend/middleware/permissions/permit';

/**
 * ABAC: Express middleware that asks Permit whether the user may deliver this order, sending the
 * user's `number_of_rides` (from the app's data) and the order's `cost`. Riders deliver orders
 * under 500; an order with free delivery (500 or more) takes a rider with 500 rides or more (the
 * "Eligible riders" user set). Admins deliver any order.
 */
export function checkRiderEligibility(permit: PermitClient, store: Store): RequestHandler {
  return async (_req, res, next) => {
    // Set by verifyIdToken and validateOrder.
    const { uid } = res.locals.user;
    const { id, totalPrice } = res.locals.order;
    const numberOfRides = store.read().rides[uid] ?? 0;

    const canRiderDeliver = await askPermit(`check deliver on order ${id}`, () =>
      permit.check({ key: uid, attributes: { number_of_rides: numberOfRides } }, 'deliver', {
        type: 'Order',
        tenant: TENANT,
        attributes: { cost: totalPrice },
      }),
    );

    if (!canRiderDeliver) {
      throw forbidden(
        `You may not deliver order ${id} (${totalPrice} 💵) with ${numberOfRides} rides.`,
      );
    }
    next();
  };
}
