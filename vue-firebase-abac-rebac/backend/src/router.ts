import { Router } from 'express';
import { createMeal, getMeals, removeMeal } from '#backend/controllers/meals';
import {
  assignRider,
  createOrder,
  deliverOrder,
  fulfillOrder,
  getOrders,
} from '#backend/controllers/orders';
import { startSession } from '#backend/controllers/session';
import type { Store } from '#backend/database';
import { prepareOrder } from '#backend/middleware/orders/prepare';
import { validateOrder } from '#backend/middleware/orders/validate';
import { checkFulfillingVendor } from '#backend/middleware/permissions/check-fulfilling-vendor';
import { checkPermission } from '#backend/middleware/permissions/check-permission';
import { checkRiderEligibility } from '#backend/middleware/permissions/check-rider-eligibility';
import { issueFreeDelivery } from '#backend/middleware/permissions/issue-free-delivery';
import type { PermitClient } from '#backend/middleware/permissions/permit';

/**
 * The API, behind verifyIdToken. Each route runs its checks in order, as Express middleware: RBAC
 * (checkPermission), ABAC (issueFreeDelivery, checkRiderEligibility) and ReBAC
 * (checkFulfillingVendor).
 */
export function createRouter(permit: PermitClient, store: Store): Router {
  const router = Router();
  const rbac = (action: string, resource: string) => checkPermission(permit, action, resource);

  router.post('/session', startSession(permit, store));

  router.get('/meals', rbac('read', 'Meal'), getMeals(store));
  router.post('/meals', rbac('create', 'Meal'), createMeal(store));
  router.delete('/meal/:id', rbac('delete', 'Meal'), removeMeal(store));

  router.get('/orders', rbac('read', 'Order'), getOrders(store));
  router.post(
    '/orders',
    rbac('create', 'Order'),
    prepareOrder(store),
    issueFreeDelivery(permit),
    createOrder(permit, store),
  );
  router.post(
    '/order/:id/fulfill',
    validateOrder(store),
    checkFulfillingVendor(permit),
    fulfillOrder(store),
  );
  router.post(
    '/order/:id/assign-rider',
    validateOrder(store),
    rbac('assign-rider', 'Order'),
    assignRider(store),
  );
  router.post(
    '/order/:id/deliver',
    validateOrder(store),
    checkRiderEligibility(permit, store),
    deliverOrder(store),
  );

  return router;
}
