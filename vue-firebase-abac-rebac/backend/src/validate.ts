import type { NewMeal, OrderLine } from '#shared/types';
import { badRequest } from '#backend/errors';

const MAX_ORDER_LINES = 20;
const MAX_QUANTITY = 99;
const MAX_PRICE = 100_000;
const ORDER_ID = /^[a-f0-9]{8}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function parseNewMeal(body: unknown): NewMeal {
  if (!isRecord(body)) throw badRequest('Send the meal as a JSON object.');
  const { name, price } = body;
  if (typeof name !== 'string' || name.trim().length < 3 || name.trim().length > 60) {
    throw badRequest('The meal name needs 3 to 60 characters.');
  }
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 || price > MAX_PRICE) {
    throw badRequest(`The price must be a number above 0 and at most ${MAX_PRICE}.`);
  }
  return { name: name.trim(), price };
}

export function parseOrderLines(body: unknown): OrderLine[] {
  const meals = isRecord(body) ? body['meals'] : undefined;
  if (!Array.isArray(meals) || meals.length === 0 || meals.length > MAX_ORDER_LINES) {
    throw badRequest(`An order needs 1 to ${MAX_ORDER_LINES} meals.`);
  }
  return meals.map((line: unknown) => {
    if (!isRecord(line) || typeof line['id'] !== 'string') {
      throw badRequest('Each order line needs a meal id.');
    }
    const quantity = line['quantity'];
    if (typeof quantity !== 'number' || !Number.isInteger(quantity)) {
      throw badRequest('Each order line needs a whole-number quantity.');
    }
    if (quantity < 1 || quantity > MAX_QUANTITY) {
      throw badRequest(`The quantity must be 1 to ${MAX_QUANTITY}.`);
    }
    return { id: line['id'], quantity };
  });
}

/** The rider an admin assigns: a name of 3 to 60 characters. */
export function parseRider(body: unknown): string {
  const rider = isRecord(body) ? body['rider'] : undefined;
  if (typeof rider !== 'string' || rider.trim().length < 3 || rider.trim().length > 60) {
    throw badRequest('The rider needs 3 to 60 characters.');
  }
  return rider.trim();
}

/** An order id from the path: 8 lowercase hex digits. */
export function parseOrderId(value: unknown): string {
  if (typeof value !== 'string' || !ORDER_ID.test(value)) {
    throw badRequest(`Invalid order id: ${String(value)}`);
  }
  return value;
}
