import type { City, Meal, Role } from '#shared/types';

/** A demo user that the setup script creates in Permit, with its roles per city. */
export interface Persona {
  key: string;
  roles: Array<{ role: Role; tenant: City }>;
  description: string;
}

export const PERSONAS: readonly Persona[] = [
  {
    key: 'customer1',
    roles: [{ role: 'customer', tenant: 'california' }],
    description: 'Orders meals in California',
  },
  {
    key: 'customer2',
    roles: [{ role: 'customer', tenant: 'washington' }],
    description: 'Orders meals in Washington',
  },
  {
    key: 'vendor1',
    roles: [{ role: 'vendor', tenant: 'california' }],
    description: 'Sells pizza in California',
  },
  {
    key: 'vendor2',
    roles: [{ role: 'vendor', tenant: 'washington' }],
    description: 'Sells seafood in Washington',
  },
  {
    key: 'rider1',
    roles: [{ role: 'rider', tenant: 'california' }],
    description: 'Delivers in California',
  },
  {
    key: 'rider2',
    roles: [{ role: 'rider', tenant: 'washington' }],
    description: 'Delivers in Washington',
  },
  {
    key: 'admin1',
    roles: [
      { role: 'admin', tenant: 'california' },
      { role: 'admin', tenant: 'washington' },
    ],
    description: 'Runs both cities',
  },
];

/** The menu the app starts with. */
export const SEED_MEALS: readonly Meal[] = [
  {
    id: 'margherita-pizza',
    name: 'Margherita pizza',
    price: 120,
    vendor: 'vendor1',
    city: 'california',
  },
  {
    id: 'pepperoni-pizza',
    name: 'Pepperoni pizza',
    price: 140,
    vendor: 'vendor1',
    city: 'california',
  },
  { id: 'clam-chowder', name: 'Clam chowder', price: 90, vendor: 'vendor2', city: 'washington' },
  { id: 'salmon-dinner', name: 'Salmon dinner', price: 260, vendor: 'vendor2', city: 'washington' },
];
