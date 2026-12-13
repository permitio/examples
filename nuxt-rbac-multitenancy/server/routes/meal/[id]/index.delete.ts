import { createError, defineEventHandler, getRouterParam } from 'h3';
import type { ApiMessage } from '#shared/types';
import { allowedCaller } from '#server/utils/api';
import { updateDatabase } from '#server/utils/database';

/**
 * Removes a meal from the caller's city's menu. The check-role middleware has checked `delete` on
 * `Meal`.
 */
export default defineEventHandler((event): ApiMessage => {
  const { tenant } = allowedCaller(event);
  const id = getRouterParam(event, 'id', { decode: true }) ?? '';
  const name = updateDatabase((data) => {
    const meal = data.meals.find((m) => m.id === id && m.city === tenant);
    if (meal === undefined) {
      throw createError({ statusCode: 404, message: `Meal ${id} not found in ${tenant}` });
    }
    data.meals = data.meals.filter((m) => m !== meal);
    return meal.name;
  });
  return { message: `${name} removed from the menu` };
});
