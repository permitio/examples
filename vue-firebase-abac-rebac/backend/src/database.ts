import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEMO_USERS, SEED_MEALS } from '#shared/demo';
import type { Meal, Order } from '#shared/types';

/** The app's data, in a JSON file standing in for a database. */
export interface StoreData {
  meals: Meal[];
  orders: Order[];
  /** Each rider's `number_of_rides`, by Firebase user ID. A delivery adds one. */
  rides: Record<string, number>;
}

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

function initialData(): StoreData {
  const rides: Record<string, number> = {};
  for (const user of DEMO_USERS) {
    if (user.rides !== undefined) rides[user.uid] = user.rides;
  }
  return { meals: SEED_MEALS.map((meal) => ({ ...meal })), orders: [], rides };
}

export function createStore(dir: string): Store {
  const path = join(dir, 'store.json');

  const read = (): StoreData =>
    existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as StoreData) : initialData();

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
