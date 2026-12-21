import type { Meal, Role } from '#shared/types';

/**
 * The tenant every check and role assignment uses. Each Permit environment has a `default` tenant;
 * this example has one city, so it needs no other.
 */
export const TENANT = 'default';

/**
 * A demo user: a Google account in the Firebase Auth emulator (emulator/seed/) whose uid is also
 * its Permit user key, with the role the setup script gives it in Permit.
 */
export interface Persona {
  uid: string;
  name: string;
  role: Role;
  /** The rides a rider has made, which the backend sends to Permit as `number_of_rides`. */
  rides?: number;
}

export const PERSONAS: readonly Persona[] = [
  { uid: 'customer1', name: 'Ada Customer', role: 'customer' },
  { uid: 'vendor1', name: 'Pizza Vendor', role: 'vendor' },
  { uid: 'vendor2', name: 'Grill Vendor', role: 'vendor' },
  { uid: 'rider1', name: 'New Rider', role: 'rider', rides: 120 },
  { uid: 'rider2', name: 'Seasoned Rider', role: 'rider', rides: 650 },
  { uid: 'admin1', name: 'Site Admin', role: 'admin' },
];

/** The menu the app starts with, before anyone creates a meal. */
export const SEED_MEALS: readonly Meal[] = [
  { id: 'margherita-pizza', name: 'Margherita pizza', price: 120, vendor: 'vendor1' },
  { id: 'party-pizza-box', name: 'Party pizza box', price: 520, vendor: 'vendor1' },
  { id: 'garlic-bread', name: 'Garlic bread', price: 40, vendor: 'vendor1' },
  { id: 'mixed-grill', name: 'Mixed grill', price: 260, vendor: 'vendor2' },
  { id: 'grilled-corn', name: 'Grilled corn', price: 30, vendor: 'vendor2' },
];
