import { createError, defineEventHandler, readBody, setResponseStatus } from 'h3';
import { DELIVERY_FEE, type MealInOrder, type Order } from '#shared/types';
import { allowedCaller } from '#server/utils/api';
import { MAX_ORDERS_PER_CITY, trimCity, updateDatabase } from '#server/utils/database';
import { parseNewOrder } from '#server/utils/validate';

/**
 * Places an order for meals from one vendor in the caller's city. The check-role middleware has
 * checked `create` on `Order`.
 */
export default defineEventHandler(async (event): Promise<{ id: number }> => {
  const { user, tenant } = allowedCaller(event);
  const lines = parseNewOrder(await readBody<unknown>(event)).meals;

  const id = updateDatabase((data) => {
    const menu = data.meals.filter((meal) => meal.city === tenant);
    const meals: MealInOrder[] = [];
    const vendors = new Set<string>();
    for (const { id: mealId, quantity } of lines) {
      const meal = menu.find((candidate) => candidate.id === mealId);
      if (meal === undefined) {
        throw createError({
          statusCode: 400,
          message: `Meal ${mealId} is not on the menu in ${tenant}`,
        });
      }
      meals.push({ id: mealId, name: meal.name, price: meal.price, quantity });
      vendors.add(meal.vendor);
    }
    const [vendor] = vendors;
    if (vendor === undefined || vendors.size > 1) {
      throw createError({ statusCode: 400, message: 'An order holds meals from one vendor only.' });
    }
    const totalPrice = meals.reduce((sum, { price, quantity }) => sum + price * quantity, 0);
    const order: Order = {
      id: data.nextOrderId++,
      city: tenant,
      meals,
      customer: user,
      vendor,
      totalPrice,
      deliveryFee: DELIVERY_FEE,
      grandTotal: totalPrice + DELIVERY_FEE,
      orderTime: new Date().toISOString(),
    };
    data.orders.unshift(order);
    data.orders = trimCity(data.orders, tenant, MAX_ORDERS_PER_CITY);
    return order.id;
  });

  setResponseStatus(event, 201);
  return { id };
});
