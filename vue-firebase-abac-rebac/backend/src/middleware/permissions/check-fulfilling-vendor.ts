import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import { forbidden } from '#backend/errors';
import { askPermit, type PermitClient } from '#backend/middleware/permissions/permit';

/**
 * ReBAC: Express middleware that lets a vendor fulfill only the orders of their own meals. The
 * check names the order instance (`key`), and Permit allows `fulfill` to the user who holds the
 * Order#vendor role on that instance (createOrder assigns it to the meals' vendor), or to an
 * admin.
 */
export function checkFulfillingVendor(permit: PermitClient): RequestHandler {
  return async (_req, res, next) => {
    // Set by verifyIdToken and validateOrder.
    const { uid } = res.locals.user;
    const { id } = res.locals.order;

    const canFulfillOrder = await askPermit(`check fulfill on order ${id}`, () =>
      permit.check(uid, 'fulfill', { type: 'Order', key: id, tenant: TENANT }),
    );

    if (!canFulfillOrder) {
      throw forbidden(`Only the vendor of order ${id} (or an admin) may fulfill it.`);
    }
    next();
  };
}
