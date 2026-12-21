import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import { ELIGIBLE_RIDER_RIDES, FREE_DELIVERY_FROM } from '#shared/types';
import { HttpError } from '#backend/errors';
import { orderOf, uidOf } from '#backend/locals';
import { isAllowed, type PermitClient } from '#backend/middleware/permissions/permit';
import type { Store } from '#backend/store';

/**
 * Express middleware for delivering an order (ABAC): sends Permit the order's cost and the user's
 * rides, and answers 403 if Permit denies. Riders may deliver orders under 500; a free-delivery
 * order needs a user with 500 or more rides; an admin may deliver any order.
 */
export function checkRiderEligibility(permit: PermitClient, store: Store): RequestHandler {
  return async (_req, res, next) => {
    const uid = uidOf(res);
    const order = orderOf(res);
    const rides = store.read().rides[uid] ?? 0;
    // Permit check: the user's rides and the order's cost go with the check, for the
    // eligible_riders user set and the order resource sets.
    const canDeliver = await isAllowed(
      permit,
      { key: uid, attributes: { number_of_rides: rides } },
      'deliver',
      { type: 'Order', tenant: TENANT, attributes: { cost: order.totalPrice } },
    );
    if (!canDeliver) {
      const needsRides =
        `Only riders with ${ELIGIBLE_RIDER_RIDES} or more rides may deliver ` +
        `a free-delivery order. You have ${rides}.`;
      throw new HttpError(
        403,
        order.totalPrice >= FREE_DELIVERY_FROM
          ? needsRides
          : 'You are not permitted to deliver orders.',
      );
    }
    next();
  };
}
