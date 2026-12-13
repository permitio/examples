import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PERSONAS, SEED_MEALS } from '#shared/demo';
import type { Meal, Order } from '#shared/types';

/**
 * The app's meals, orders and riders' ride counts, in a JSON file standing in for a database. The
 * backend sends Permit what a check needs from it: an order's cost and key, a rider's rides.
 */
export interface StoreData {
  meals: Meal[];
  orders: Order[];
  nextOrderId: number;
  /** Deliveries made, by uid. */
  rides: Record<string, number>;
}

const seedRides = (): Record<string, number> =>
  Object.fromEntries(
    PERSONAS.flatMap(({ uid, rides }) => (rides === undefined ? [] : [[uid, rides]])),
  );

export interface Store {
  read(): StoreData;
  /**
   * Reads the data, applies `change`, and writes it back, all synchronously, so no other request
   * runs in between. When `change` throws, nothing is written.
   */
  update<T>(change: (data: StoreData) => T): T;
}

/** The store keeps the newest meals and orders (newest first) and drops older ones. */
export const MAX_MEALS = 30;
export const MAX_ORDERS = 50;

export function createStore(dir: string): Store {
  const path = join(dir, 'store.json');

  const read = (): StoreData => {
    if (!existsSync(path)) {
      return {
        meals: SEED_MEALS.map((meal) => ({ ...meal })),
        orders: [],
        nextOrderId: 1,
        rides: seedRides(),
      };
    }
    return JSON.parse(readFileSync(path, 'utf8')) as StoreData;
  };

  const write = (data: StoreData): void => {
    mkdirSync(dir, { recursive: true });
    data.meals = data.meals.slice(0, MAX_MEALS);
    data.orders = data.orders.slice(0, MAX_ORDERS);
    // Write to a temporary file and rename it, so a crash never leaves half a file.
    writeFileSync(`${path}.tmp`, JSON.stringify(data, null, 2));
    renameSync(`${path}.tmp`, path);
  };

  return {
    read,
    update(change) {
      const data = read();
      const result = change(data);
      write(data);
      return result;
    },
  };
}
