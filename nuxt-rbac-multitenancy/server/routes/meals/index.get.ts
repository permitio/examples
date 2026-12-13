import { defineEventHandler } from 'h3';
import type { Meal } from '#shared/types';
import { allowedCaller } from '#server/utils/api';
import { readDatabase } from '#server/utils/database';

/** The caller's city's menu. The check-role middleware has checked `read` on `Meal`. */
export default defineEventHandler((event): Meal[] => {
  const { tenant } = allowedCaller(event);
  return readDatabase().meals.filter((meal) => meal.city === tenant);
});
