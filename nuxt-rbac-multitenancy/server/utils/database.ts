import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createError } from 'h3';
import { SEED_MEALS } from '#shared/demo';
import type { City, Meal, Order } from '#shared/types';

/**
 * The app's meals and orders, in a JSON file standing in for a database. Permit holds no copy of
 * them: the RBAC checks need only the resource type and the city.
 */
export interface Database {
  meals: Meal[];
  orders: Order[];
  nextOrderId: number;
}

/** How many meals and orders each city keeps; older ones are dropped. */
export const MAX_MEALS_PER_CITY = 10;
export const MAX_ORDERS_PER_CITY = 50;

const databasePath = () => join(process.env['DATA_DIR'] || '.data', 'database.json');

/** Reads the data, starting from the demo menu when there is no file yet. */
export function readDatabase(): Database {
  const path = databasePath();
  if (!existsSync(path)) {
    return { meals: SEED_MEALS.map((meal) => ({ ...meal })), orders: [], nextOrderId: 1 };
  }
  return JSON.parse(readFileSync(path, 'utf8')) as Database;
}

/** Writes all the data; the rename makes the write atomic. */
export function writeDatabase(data: Database): void {
  const path = databasePath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(data, null, 2));
  renameSync(`${path}.tmp`, path);
}

/**
 * Reads the data, applies `change`, and writes it back, all synchronously, so no other request runs
 * in between. When `change` throws, nothing is written.
 */
export function updateDatabase<T>(change: (data: Database) => T): T {
  const data = readDatabase();
  const result = change(data);
  writeDatabase(data);
  return result;
}

/** Keeps the newest `max` items of `city` (the lists hold the newest first). */
export function trimCity<T extends { city: City }>(items: T[], city: City, max: number): T[] {
  let seen = 0;
  return items.filter((item) => item.city !== city || ++seen <= max);
}

/** The order with this id in this city; a 404 when there is none. */
export function findOrder(data: Database, id: string | undefined, city: City): Order {
  const order = data.orders.find((candidate) => String(candidate.id) === id);
  if (order === undefined || order.city !== city) {
    throw createError({ statusCode: 404, message: `Order ${id ?? ''} not found in ${city}` });
  }
  return order;
}
