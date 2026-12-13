import type { RequestHandler } from 'express';
import { notFound } from '#backend/errors';
import type { Store } from '#backend/store';
import { parseOrderId } from '#backend/validate';

/** Express middleware that finds the order `/order/:id/...` names and keeps it in `res.locals`. */
export function validateOrder(store: Store): RequestHandler {
  return (req, res, next) => {
    const id = parseOrderId(req.params['id']);
    const order = store.read().orders.find((candidate) => candidate.id === id);
    if (order === undefined) throw notFound(`Order ${id} not found`);
    res.locals['order'] = order;
    next();
  };
}
