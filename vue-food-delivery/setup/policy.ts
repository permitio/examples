// The policy the setup script writes to Permit, as data: two resources and four roles (RBAC).
import type { ResourceCreate, RoleCreate } from 'permitio';
import type { Role } from '#shared/types';

const MEAL_ACTIONS = ['create', 'read', 'delete'] as const;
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
 * The roles and what each may do. Vendors fulfill orders and riders deliver them through these
 * roles; an admin may do everything, including what vendors and riders do.
 */
export const ROLES: ReadonlyArray<RoleCreate & { key: Role; permissions: Permission[] }> = [
  {
    key: 'customer',
    name: 'Customer',
    permissions: ['Meal:read', 'Order:create', 'Order:read'],
  },
  {
    key: 'vendor',
    name: 'Vendor',
    permissions: ['Meal:create', 'Meal:read', 'Meal:delete', 'Order:read', 'Order:fulfill'],
  },
  { key: 'rider', name: 'Rider', permissions: ['Order:read', 'Order:deliver'] },
  {
    key: 'admin',
    name: 'Admin',
    permissions: [
      ...MEAL_ACTIONS.map((action) => `Meal:${action}` as const),
      ...ORDER_ACTIONS.map((action) => `Order:${action}` as const),
    ],
  },
];
