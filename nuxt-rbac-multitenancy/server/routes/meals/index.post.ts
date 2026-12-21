import { defineEventHandler, readBody, setResponseStatus } from 'h3';
import { nanoid } from 'nanoid';
import { allowedCaller } from '#server/utils/api';
import { MAX_MEALS_PER_CITY, trimCity, updateDatabase } from '#server/utils/database';
import { parseNewMeal } from '#server/utils/validate';

/**
 * Adds a meal to the caller's city's menu, sold by the caller. The check-role middleware has
 * checked `create` on `Meal`.
 */
export default defineEventHandler(async (event): Promise<{ id: string }> => {
  const { user, tenant } = allowedCaller(event);
  const { name, price } = parseNewMeal(await readBody<unknown>(event));
  const id = nanoid();
  updateDatabase((data) => {
    data.meals.unshift({ id, name, price, vendor: user, city: tenant });
    data.meals = trimCity(data.meals, tenant, MAX_MEALS_PER_CITY);
  });
  setResponseStatus(event, 201);
  return { id };
});
