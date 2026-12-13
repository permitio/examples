// What one middleware leaves in `res.locals` for the next, read back with its type.
import type { Response } from 'express';
import type { Order } from '#shared/types';

/**
 * The Firebase uid of the signed-in user, which `verifyIdToken` sets. It is also the user's key in
 * Permit.
 */
export function uidOf(res: Response): string {
  const uid: unknown = res.locals['uid'];
  if (typeof uid !== 'string') throw new Error('verifyIdToken must run before this middleware.');
  return uid;
}

/** The order the request names (`/order/:id/...`), which `validateOrder` finds. */
export function orderOf(res: Response): Order {
  const order: unknown = res.locals['order'];
  if (order === undefined) throw new Error('validateOrder must run before this middleware.');
  return order as Order;
}

/** The order being placed, which `prepareOrder` builds and `issueFreeDelivery` may change. */
export function newOrderOf(res: Response): Omit<Order, 'id'> {
  const order: unknown = res.locals['newOrder'];
  if (order === undefined) throw new Error('prepareOrder must run before this middleware.');
  return order as Omit<Order, 'id'>;
}
