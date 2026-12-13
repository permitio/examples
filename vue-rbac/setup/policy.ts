// The policy the setup script writes to Permit, as data: two resources and four roles (RBAC), as
// the blog post "How to Implement Role-Based Access Control (RBAC) in Vue.js" plans them.
import type { ResourceCreate, RoleCreate } from 'permitio';
import type { Role } from '#shared/types';

/**
 * Permit suggests these four for a new resource. The app has no meal editing, so `update` is
 * unused.
 */
const MEAL_ACTIONS = ['create', 'read', 'update', 'delete'] as const;
const ORDER_ACTIONS = ['create', 'read', 'fulfill', 'assign-rider', 'deliver'] as const;

type Permission =
  | `Meal:${(typeof MEAL_ACTIONS)[number]}`
  | `Order:${(typeof ORDER_ACTIONS)[number]}`;

const actions = (keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, {}]));

export const RESOURCES: readonly ResourceCreate[] = [
  { key: 'Meal', name: 'Meal', actions: actions(MEAL_ACTIONS) },
  { key: 'Order', name: 'Order', actions: actions(ORDER_ACTIONS) },
];

/**
 * The roles and what each may do. Every role reads meals and orders; customers place orders,
 * vendors manage meals and fulfill orders, riders deliver them, and an admin may do everything.
 */
export const ROLES: ReadonlyArray<RoleCreate & { key: Role; permissions: Permission[] }> = [
  {
    key: 'customer',
    name: 'Customer',
    permissions: ['Meal:read', 'Order:read', 'Order:create'],
  },
  {
    key: 'vendor',
    name: 'Vendor',
    permissions: [
      'Meal:read',
      'Meal:create',
      'Meal:update',
      'Meal:delete',
      'Order:read',
      'Order:fulfill',
    ],
  },
  { key: 'rider', name: 'Rider', permissions: ['Meal:read', 'Order:read', 'Order:deliver'] },
  {
    key: 'admin',
    name: 'Admin',
    permissions: [
      ...MEAL_ACTIONS.map((action) => `Meal:${action}` as const),
      ...ORDER_ACTIONS.map((action) => `Order:${action}` as const),
    ],
  },
];
