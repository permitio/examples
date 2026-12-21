import { Router } from 'express';
import type { MealInOrder, Order } from '#shared/types';
import { badRequest, conflict, notFound } from '#server/errors';
import { callerOf, checkPermission } from '#server/permissions';
import type { PermitClient } from '#server/permit';
import type { Store, StoreData } from '#server/store';
import { parseOrderId, parseOrderLines, parseRider } from '#server/validate';

function findOrder(data: StoreData, id: number): Order {
  const order = data.orders.find((candidate) => candidate.id === id);
  if (order === undefined) throw notFound(`Order ${id} not found`);
  return order;
}

export function orderRoutes(permit: PermitClient, store: Store): Router {
  const router = Router();

  router.get('/orders', checkPermission(permit, 'read', 'Order'), (_req, res) => {
    res.json({ success: true, data: store.read().orders });
  });

  router.post('/orders', checkPermission(permit, 'create', 'Order'), (req, res) => {
    const lines = parseOrderLines(req.body);
    const customer = callerOf(req);
    const order = store.update((data) => {
      // Prices come from the menu, not from the request.
      const meals: MealInOrder[] = lines.map(({ id, quantity }) => {
        const meal = data.meals.find((candidate) => candidate.id === id);
        if (meal === undefined) throw badRequest(`Meal ${id} is not on the menu`);
        return { ...meal, quantity };
      });
      const vendors = new Set(meals.map((meal) => meal.vendor));
      const [vendor] = vendors;
      if (vendor === undefined || vendors.size > 1) {
        throw badRequest('Order from one vendor at a time.');
      }
      const placed: Order = {
        id: data.nextOrderId,
        meals,
        totalPrice: meals.reduce((sum, meal) => sum + meal.price * meal.quantity, 0),
        orderTime: new Date().toISOString(),
        vendor,
        customer,
      };
      data.nextOrderId += 1;
      data.orders.unshift(placed);
      return placed;
    });
    res.status(201).json({ success: true, data: order, message: `Order ${order.id} placed` });
  });

  router.post('/order/:id/fulfill', checkPermission(permit, 'fulfill', 'Order'), (req, res) => {
    const id = parseOrderId(req.params['id']);
    const order = store.update((data) => {
      const found = findOrder(data, id);
      if (found.fulfilledTime) throw conflict(`Order ${id} is already fulfilled`);
      found.fulfilledTime = new Date().toISOString();
      return found;
    });
    res.json({ success: true, data: order, message: `Order ${id} fulfilled` });
  });

  router.post(
    '/order/:id/assign-rider',
    checkPermission(permit, 'assign-rider', 'Order'),
    (req, res) => {
      const id = parseOrderId(req.params['id']);
      const rider = parseRider(req.body);
      const admin = callerOf(req);
      const order = store.update((data) => {
        const found = findOrder(data, id);
        if (found.riderAssignedTime) throw conflict(`Order ${id} already has a rider`);
        Object.assign(found, { admin, rider, riderAssignedTime: new Date().toISOString() });
        return found;
      });
      res.json({ success: true, data: order, message: `${rider} assigned to order ${id}` });
    },
  );

  router.post('/order/:id/deliver', checkPermission(permit, 'deliver', 'Order'), (req, res) => {
    const id = parseOrderId(req.params['id']);
    const order = store.update((data) => {
      const found = findOrder(data, id);
      if (found.deliveredTime) throw conflict(`Order ${id} is already delivered`);
      found.deliveredTime = new Date().toISOString();
      return found;
    });
    res.json({ success: true, data: order, message: `Order ${id} delivered` });
  });

  return router;
}
