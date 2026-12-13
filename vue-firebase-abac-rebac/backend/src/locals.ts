// What the middleware share through `res.locals` while handling one request.
import type { Order } from '#shared/types';

/** The signed-in Firebase user, as verifyIdToken found them in the ID token. */
export interface SignedInUser {
  uid: string;
  email?: string;
  name: string;
}

declare global {
  namespace Express {
    interface Locals {
      /** Set by verifyIdToken, for every /api route. */
      user: SignedInUser;
      /** Set by validateOrder, on the routes of one order. */
      order: Order;
      /** Set by prepareOrder, then completed by issueFreeDelivery. */
      newOrder: Order;
    }
  }
}
