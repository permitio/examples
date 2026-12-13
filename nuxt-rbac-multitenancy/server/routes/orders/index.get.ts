import { defineEventHandler } from 'h3';
import type { Order } from '#shared/types';
import { allowedCaller } from '#server/utils/api';
import { readDatabase } from '#server/utils/database';

/**
 * The caller's city's orders, newest first. The check-role middleware has checked `read` on
 * `Order`.
 */
export default defineEventHandler((event): Order[] => {
  const { tenant } = allowedCaller(event);
  return readDatabase().orders.filter((order) => order.city === tenant);
});
