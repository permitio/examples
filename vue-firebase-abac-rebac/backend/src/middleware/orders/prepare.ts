import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { DELIVERY_FEE } from '#shared/demo';
import type { MealInOrder } from '#shared/types';
import { badRequest } from '#backend/errors';
import type { Store } from '#backend/database';
import { parseOrderLines } from '#backend/validate';

/**
 * Express middleware that builds the new order from the request: its meals at menu prices, from one
 * vendor, with the delivery fee. issueFreeDelivery may waive the fee before createOrder saves it.
 */
export function prepareOrder(store: Store): RequestHandler {
  return (req, res, next) => {
    const lines = parseOrderLines(req.body);
    const { meals: menu } = store.read();

    // Prices come from the menu, not from the request.
    const meals: MealInOrder[] = lines.map(({ id, quantity }) => {
      const meal = menu.find((candidate) => candidate.id === id);
      if (meal === undefined) throw badRequest(`Meal ${id} is not on the menu.`);
      return { ...meal, quantity };
    });
    const vendors = new Set(meals.map((meal) => meal.vendor));
    const [first] = meals;
    if (first === undefined || vendors.size > 1) {
      throw badRequest('Order from one vendor at a time.');
    }

    const totalPrice = meals.reduce((sum, meal) => sum + meal.price * meal.quantity, 0);
    const { uid, name } = res.locals.user;
    res.locals.newOrder = {
      // 8 hex digits: unique enough for the demo, and never an id an earlier run used in Permit.
      id: randomUUID().slice(0, 8),
      meals,
      totalPrice,
      deliveryFee: DELIVERY_FEE,
      grandTotal: totalPrice + DELIVERY_FEE,
      orderTime: new Date().toISOString(),
      vendor: first.vendor,
      vendorName: first.vendorName,
      customer: uid,
      customerName: name,
    };
    next();
  };
}
