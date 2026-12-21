import type { Meal, Role } from '#shared/types';

/**
 * The tenant every check and role assignment uses. Each Permit environment has a `default` tenant;
 * this example has one city, so it needs no other.
 */
export const TENANT = 'default';

/** The demo users the setup script creates, one per role. The sidebar switches between them. */
export const DEMO_USERS: ReadonlyArray<{ key: string; role: Role }> = [
  { key: 'customer1', role: 'customer' },
  { key: 'rider1', role: 'rider' },
  { key: 'vendor1', role: 'vendor' },
  { key: 'admin1', role: 'admin' },
];

/** The menu the app starts with, before anyone creates a meal. */
export const SEED_MEALS: readonly Meal[] = [
  { id: 'margherita-pizza', name: 'Margherita pizza', price: 120, vendor: 'vendor1' },
  { id: 'pepperoni-pizza', name: 'Pepperoni pizza', price: 140, vendor: 'vendor1' },
  { id: 'garlic-bread', name: 'Garlic bread', price: 40, vendor: 'vendor1' },
];
