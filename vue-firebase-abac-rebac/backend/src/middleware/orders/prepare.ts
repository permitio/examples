import type { RequestHandler } from 'express';
import { DELIVERY_FEE, type MealInOrder, type Order } from '#shared/types';
import { badRequest } from '#backend/errors';
import { uidOf } from '#backend/locals';
import type { Store } from '#backend/store';
import { parseOrderLines } from '#backend/validate';

/**
 * Express middleware that builds the order being placed into `res.locals.newOrder`: the meals at
 * their menu prices, their vendor, the signed-in user as the customer, and the delivery fee.
 */
export function prepareOrder(store: Store): RequestHandler {
  return (req, res, next) => {
    const lines = parseOrderLines(req.body);
    const menu = store.read().meals;
    // Prices come from the menu, not from the request.
    const meals: MealInOrder[] = lines.map(({ id, quantity }) => {
      const meal = menu.find((candidate) => candidate.id === id);
      if (meal === undefined) throw badRequest(`Meal ${id} is not on the menu`);
      return { ...meal, quantity };
    });
    const vendors = new Set(meals.map((meal) => meal.vendor));
    const [vendor] = vendors;
    if (vendor === undefined || vendors.size > 1) {
      throw badRequest('Order from one vendor at a time.');
    }
    const totalPrice = meals.reduce((sum, meal) => sum + meal.price * meal.quantity, 0);
    const newOrder: Omit<Order, 'id'> = {
      meals,
      totalPrice,
      deliveryFee: DELIVERY_FEE,
      grandTotal: totalPrice + DELIVERY_FEE,
      orderTime: new Date().toISOString(),
      vendor,
      customer: uidOf(res),
    };
    res.locals['newOrder'] = newOrder;
    next();
  };
}
