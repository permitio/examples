import { createError, defineEventHandler, getRouterParam, readBody } from 'h3';
import type { ApiMessage } from '#shared/types';
import { allowedCaller, isAllowed } from '#server/utils/api';
import { findOrder, readDatabase, updateDatabase } from '#server/utils/database';
import { parseRider } from '#server/utils/validate';

/**
 * Assigns a rider to an order. The check-role middleware has checked `assign-rider` on `Order`
 * (admins only).
 */
export default defineEventHandler(async (event): Promise<ApiMessage> => {
  const caller = allowedCaller(event);
  const { tenant } = caller;
  const id = getRouterParam(event, 'id');
  const rider = parseRider(await readBody<unknown>(event));
  findOrder(readDatabase(), id, tenant);

  // Permit check, for the rider rather than the caller: only someone who may deliver orders in this
  // city can be assigned to one. A rider in another city has no role here (multitenancy).
  if (!(await isAllowed(rider, 'deliver', 'Order', tenant))) {
    throw createError({
      statusCode: 400,
      message: `${rider} may not deliver orders in ${tenant}: grant them the rider role there first`,
    });
  }

  const order = updateDatabase((data) => {
    const current = findOrder(data, id, tenant);
    if (current.riderAssignedTime !== undefined) {
      throw createError({ statusCode: 409, message: `Order ${current.id} already has a rider` });
    }
    current.admin = caller.user;
    current.rider = rider;
    current.riderAssignedTime = new Date().toISOString();
    return current;
  });
  return { message: `${rider} assigned to order ${order.id}` };
});
