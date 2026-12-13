import type { RequestHandler } from 'express';
import { TENANT } from '#shared/demo';
import type { Order } from '#shared/types';
import { conflict, notFound } from '#backend/errors';
import type { Store, StoreData } from '#backend/database';
import { askPermit, type PermitClient } from '#backend/middleware/permissions/permit';
import { parseRider } from '#backend/validate';

function findOrder(data: StoreData, id: string): Order {
  const order = data.orders.find((candidate) => candidate.id === id);
  if (order === undefined) throw notFound(`Order ${id} not found.`);
  return order;
}

export const getOrders =
  (store: Store): RequestHandler =>
  (_req, res) => {
    res.json({ success: true, data: store.read().orders });
  };

/**
 * Saves the order prepared by prepareOrder and issueFreeDelivery. First it tells Permit about the
 * relationship the ReBAC check needs: the order becomes a resource instance (`Order:<id>`), and the
 * meals' vendor gets the Order#vendor role on it. When Permit can't be reached, nothing is saved.
 */
export const createOrder =
  (permit: PermitClient, store: Store): RequestHandler =>
  async (_req, res) => {
    const order = res.locals.newOrder;
    await askPermit(`create the instance of order ${order.id}`, () =>
      permit.api.resourceInstances.create({ key: order.id, resource: 'Order', tenant: TENANT }),
    );
    await askPermit(`make ${order.vendor} the vendor of order ${order.id}`, () =>
      permit.api.roleAssignments.assign({
        user: order.vendor,
        role: 'vendor',
        resource_instance: `Order:${order.id}`,
        tenant: TENANT,
      }),
    );
    store.update((data) => data.orders.unshift(order));
    const fee = order.deliveryFee === 0 ? 'free delivery' : `delivery ${order.deliveryFee} 💵`;
    res.status(201).json({
      success: true,
      data: order,
      message: `Order ${order.id} placed with ${fee}`,
    });
  };

export const fulfillOrder =
  (store: Store): RequestHandler =>
  (_req, res) => {
    const { id } = res.locals.order;
    const order = store.update((data) => {
      const found = findOrder(data, id);
      if (found.fulfilledTime) throw conflict(`Order ${id} is already fulfilled.`);
      found.fulfilledTime = new Date().toISOString();
      return found;
    });
    res.json({ success: true, data: order, message: `Order ${id} fulfilled` });
  };

export const assignRider =
  (store: Store): RequestHandler =>
  (req, res) => {
    const { id } = res.locals.order;
    const rider = parseRider(req.body);
    const admin = res.locals.user.name;
    const order = store.update((data) => {
      const found = findOrder(data, id);
      if (found.riderAssignedTime) throw conflict(`Order ${id} already has a rider.`);
      Object.assign(found, { admin, rider, riderAssignedTime: new Date().toISOString() });
      return found;
    });
    res.json({ success: true, data: order, message: `${rider} assigned to order ${id}` });
  };

/** Marks the order delivered and adds one to the deliverer's `number_of_rides`. */
export const deliverOrder =
  (store: Store): RequestHandler =>
  (_req, res) => {
    const { id } = res.locals.order;
    const { uid, name } = res.locals.user;
    const order = store.update((data) => {
      const found = findOrder(data, id);
      if (found.deliveredTime) throw conflict(`Order ${id} is already delivered.`);
      found.deliveredTime = new Date().toISOString();
      found.deliveredBy = name;
      data.rides[uid] = (data.rides[uid] ?? 0) + 1;
      return found;
    });
    res.json({ success: true, data: order, message: `Order ${id} delivered` });
  };
