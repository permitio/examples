import { createError, defineEventHandler, getRouterParam } from 'h3';
import type { ApiMessage } from '#shared/types';
import { allowedCaller } from '#server/utils/api';
import { findOrder, updateDatabase } from '#server/utils/database';

/**
 * Marks an order as ready for delivery. The check-role middleware has checked `fulfill` on `Order`:
 * any vendor or admin in the city may fulfill any of its orders.
 */
export default defineEventHandler((event): ApiMessage => {
  const { tenant } = allowedCaller(event);
  const id = getRouterParam(event, 'id');
  const order = updateDatabase((data) => {
    const current = findOrder(data, id, tenant);
    if (current.fulfilledTime !== undefined) {
      throw createError({ statusCode: 409, message: `Order ${current.id} is already fulfilled` });
    }
    current.fulfilledTime = new Date().toISOString();
    return current;
  });
  return { message: `Order ${order.id} fulfilled` };
});
