import { createError, defineEventHandler, getRouterParam } from 'h3';
import type { ApiMessage } from '#shared/types';
import { allowedCaller } from '#server/utils/api';
import { findOrder, updateDatabase } from '#server/utils/database';

/**
 * Marks an order as delivered. The check-role middleware has checked `deliver` on `Order`: with
 * RBAC alone, any rider or admin in the city may deliver any of its orders once it is fulfilled and
 * has a rider.
 */
export default defineEventHandler((event): ApiMessage => {
  const { tenant } = allowedCaller(event);
  const id = getRouterParam(event, 'id');
  const order = updateDatabase((data) => {
    const current = findOrder(data, id, tenant);
    if (current.deliveredTime !== undefined) {
      throw createError({ statusCode: 409, message: `Order ${current.id} is already delivered` });
    }
    if (current.fulfilledTime === undefined) {
      throw createError({ statusCode: 409, message: `Order ${current.id} is not fulfilled yet` });
    }
    if (current.riderAssignedTime === undefined) {
      throw createError({ statusCode: 409, message: `Order ${current.id} has no rider yet` });
    }
    current.deliveredTime = new Date().toISOString();
    return current;
  });
  return { message: `Order ${order.id} delivered` };
});
