import { Router, type Response } from 'express';
import { TENANT } from '#shared/demo';
import type { Order } from '#shared/types';
import { conflict } from '#backend/errors';
import { newOrderOf, orderOf, uidOf } from '#backend/locals';
import { prepareOrder } from '#backend/middleware/orders/prepare';
import { validateOrder } from '#backend/middleware/orders/validate';
import { checkFulfillingVendor } from '#backend/middleware/permissions/check-fulfilling-vendor';
import { checkPermission } from '#backend/middleware/permissions/check-permission';
import { checkRiderEligibility } from '#backend/middleware/permissions/check-rider-eligibility';
import { issueFreeDelivery } from '#backend/middleware/permissions/issue-free-delivery';
import {
  permitFailure,
  permitStatus,
  type PermitClient,
} from '#backend/middleware/permissions/permit';
import { MAX_ORDERS, type Store, type StoreData } from '#backend/store';
import { parseRider } from '#backend/validate';

/**
 * Registers a new order in Permit as an `Order` instance and gives its vendor `Order#Vendor` on it,
 * which `checkFulfillingVendor` relies on (ReBAC).
 */
async function syncOrder(permit: PermitClient, id: number, vendor: string): Promise<void> {
  const key = String(id);
  const { api } = permit;
  // Permit write: registers the order as an Order instance.
  const register = () => api.resourceInstances.create({ key, resource: 'Order', tenant: TENANT });
  try {
    try {
      await register();
    } catch (error) {
      if (permitStatus(error) !== 409) throw error;
      // The app's data was reset (a new volume or .data folder), so its order numbers start over,
      // and Permit still holds an instance from an earlier order with this number. Permit write:
      // deletes it, with its instance role assignments, and registers it afresh.
      await api.resourceInstances.delete(`Order:${key}`);
      await register();
    }
  } catch (error) {
    throw permitFailure(`register order ${key}`, error);
  }
  try {
    // Permit write: makes the meals' vendor the order's vendor, so they may fulfill it (ReBAC).
    await api.roleAssignments.assign({
      user: vendor,
      role: 'Vendor',
      resource_instance: `Order:${key}`,
      tenant: TENANT,
    });
  } catch (error) {
    throw permitFailure(`make ${vendor} the vendor of order ${key}`, error);
  }
}

/** Deletes the Permit instances of orders the store dropped; a failure is only logged. */
async function dropOrders(permit: PermitClient, ids: number[]): Promise<void> {
  const results = await Promise.allSettled(
    // Permit write: deletes the instance and its instance role assignments.
    ids.map((id) => permit.api.resourceInstances.delete(`Order:${id}`)),
  );
  results.forEach((result, index) => {
    if (result.status === 'rejected' && permitStatus(result.reason) !== 404) {
      const reason = result.reason instanceof Error ? result.reason.message : result.reason;
      console.error(`Permit could not delete Order:${ids[index]}: ${String(reason)}`);
    }
  });
}

export function orderRoutes(store: Store, permit: PermitClient): Router {
  const router = Router();
  const can = (action: string) => checkPermission(permit, action, 'Order');
  const findOrder = validateOrder(store);

  /** Applies `change` to the stored copy of the request's order and answers with it. */
  const updateOrder = (
    res: Response,
    change: (order: Order, data: StoreData) => void,
    message: string,
  ) => {
    const { id } = orderOf(res);
    const order = store.update((data) => {
      const found = data.orders.find((candidate) => candidate.id === id);
      if (found === undefined) throw conflict(`Order ${id} was removed meanwhile`);
      change(found, data);
      return found;
    });
    res.json({ success: true, data: order, message });
  };

  router.get('/orders', can('read'), (_req, res) => {
    res.json({ success: true, data: store.read().orders });
  });

  router.post(
    '/orders',
    can('create'),
    prepareOrder(store),
    issueFreeDelivery(permit),
    async (_req, res) => {
      const placed = newOrderOf(res);
      const id = store.update((data) => data.nextOrderId++);
      await syncOrder(permit, id, placed.vendor);
      const order: Order = { id, ...placed };
      const dropped = store.update((data) => {
        data.orders.unshift(order);
        return data.orders.slice(MAX_ORDERS).map((old) => old.id);
      });
      await dropOrders(permit, dropped);
      res.status(201).json({ success: true, data: order, message: `Order ${id} placed` });
    },
  );

  router.post('/order/:id/fulfill', findOrder, checkFulfillingVendor(permit), (_req, res) => {
    const { id } = orderOf(res);
    updateOrder(
      res,
      (order) => {
        if (order.fulfilledTime) throw conflict(`Order ${id} is already fulfilled`);
        order.fulfilledTime = new Date().toISOString();
      },
      `Order ${id} fulfilled`,
    );
  });

  router.post('/order/:id/assign-rider', can('assign-rider'), findOrder, (req, res) => {
    const { id } = orderOf(res);
    const rider = parseRider(req.body);
    const admin = uidOf(res);
    updateOrder(
      res,
      (order) => {
        if (order.riderAssignedTime) throw conflict(`Order ${id} already has a rider`);
        Object.assign(order, { admin, rider, riderAssignedTime: new Date().toISOString() });
      },
      `${rider} assigned to order ${id}`,
    );
  });

  router.post(
    '/order/:id/deliver',
    findOrder,
    checkRiderEligibility(permit, store),
    (_req, res) => {
      const { id } = orderOf(res);
      const rider = uidOf(res);
      updateOrder(
        res,
        (order, data) => {
          if (order.deliveredTime) throw conflict(`Order ${id} is already delivered`);
          order.deliveredTime = new Date().toISOString();
          data.rides[rider] = (data.rides[rider] ?? 0) + 1;
        },
        `Order ${id} delivered`,
      );
    },
  );

  return router;
}
