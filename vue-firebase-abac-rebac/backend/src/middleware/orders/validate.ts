import type { RequestHandler } from 'express';
import { notFound } from '#backend/errors';
import type { Store } from '#backend/database';
import { parseOrderId } from '#backend/validate';

/** Express middleware that finds the order in the path and puts it in `res.locals.order`. */
export function validateOrder(store: Store): RequestHandler {
  return (req, res, next) => {
    const id = parseOrderId(req.params['id']);
    const order = store.read().orders.find((candidate) => candidate.id === id);
    if (order === undefined) throw notFound(`Order ${id} not found.`);
    res.locals.order = order;
    next();
  };
}
