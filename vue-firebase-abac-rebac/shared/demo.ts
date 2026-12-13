import type { Meal, Role } from '#shared/types';

/**
 * The tenant every check and role assignment uses. Each Permit environment has a `default` tenant;
 * this example has one city, so it needs no other.
 */
export const TENANT = 'default';

/** What an order costs to deliver, unless Permit allows `create-with-free-delivery`. */
export const DELIVERY_FEE = 50;

/** The `cost` from which an order is in the "Free delivery orders" resource set. */
export const FREE_DELIVERY_FROM = 500;

/** The `number_of_rides` from which a rider is in the "Eligible riders" user set. */
export const ELIGIBLE_RIDES_FROM = 500;

/**
 * The Firebase project ID of the Auth Emulator. A `demo-` project needs no Google account: the
 * emulator accepts it, and Firebase refuses to use it against real servers.
 */
export const EMULATOR_PROJECT_ID = 'demo-food-delivery';

export interface DemoUser {
  /** The Firebase user ID, which is also the Permit user key. */
  uid: string;
  email: string;
  name: string;
  role: Role;
  /** Riders only: the `number_of_rides` the app starts them with. */
  rides?: number;
}

/**
 * The demo users. With the Auth Emulator, setup creates them in Firebase (password DEMO_PASSWORD)
 * and in Permit, with these Firebase user IDs, so the sign-in page lists them.
 */
export const DEMO_USERS: readonly DemoUser[] = [
  { uid: 'customer1', email: 'customer1@example.com', name: 'Cora Customer', role: 'customer' },
  { uid: 'vendor1', email: 'vendor1@example.com', name: 'Pizza Palace', role: 'vendor' },
  { uid: 'vendor2', email: 'vendor2@example.com', name: 'Sushi Spot', role: 'vendor' },
  { uid: 'rider1', email: 'rider1@example.com', name: 'Rita Rider', role: 'rider', rides: 620 },
  { uid: 'rider2', email: 'rider2@example.com', name: 'Ravi Rider', role: 'rider', rides: 40 },
  { uid: 'admin1', email: 'admin1@example.com', name: 'Ada Admin', role: 'admin' },
];

/** The password of every demo user. They exist only in the local Auth Emulator. */
export const DEMO_PASSWORD = 'food-delivery-demo';

/** The menu the app starts with, before any vendor creates a meal. */
export const SEED_MEALS: readonly Meal[] = [
  {
    id: 'margherita',
    name: 'Margherita pizza',
    price: 120,
    vendor: 'vendor1',
    vendorName: 'Pizza Palace',
  },
  {
    id: 'pepperoni',
    name: 'Pepperoni pizza',
    price: 140,
    vendor: 'vendor1',
    vendorName: 'Pizza Palace',
  },
  {
    id: 'party-pizza',
    name: 'Party pizza (8 slices)',
    price: 380,
    vendor: 'vendor1',
    vendorName: 'Pizza Palace',
  },
  {
    id: 'salmon-roll',
    name: 'Salmon roll',
    price: 90,
    vendor: 'vendor2',
    vendorName: 'Sushi Spot',
  },
  {
    id: 'sushi-platter',
    name: 'Sushi platter',
    price: 450,
    vendor: 'vendor2',
    vendorName: 'Sushi Spot',
  },
];
