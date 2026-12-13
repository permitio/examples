// The policy the setup script writes to Permit: the RBAC model the blog post builds in the Permit
// dashboard, as data.
import type { ResourceCreate, RoleCreate, TenantCreate } from 'permitio';
import type { Role } from '#shared/types';

const MEAL_ACTIONS = ['create', 'read', 'update', 'delete'] as const;
const ORDER_ACTIONS = ['create', 'read', 'fulfill', 'assign-rider', 'deliver'] as const;

type MealAction = (typeof MEAL_ACTIONS)[number];
type OrderAction = (typeof ORDER_ACTIONS)[number];
type Permission = `Meal:${MealAction}` | `Order:${OrderAction}`;

const actions = (keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, {}]));

export const RESOURCES: readonly ResourceCreate[] = [
  { key: 'Meal', name: 'Meal', actions: actions(MEAL_ACTIONS) },
  { key: 'Order', name: 'Order', actions: actions(ORDER_ACTIONS) },
];

/** One tenant per city. A role granted in one city grants nothing in the other. */
export const TENANTS: readonly TenantCreate[] = [
  { key: 'california', name: 'California' },
  { key: 'washington', name: 'Washington' },
];

/** The roles and what each may do, in every city where a user holds it (RBAC). */
export const ROLE_PERMISSIONS: ReadonlyArray<
  RoleCreate & { key: Role; permissions: Permission[] }
> = [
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
      'Meal:read',
      'Meal:create',
      'Meal:update',
      'Meal:delete',
      'Order:read',
      'Order:create',
      'Order:fulfill',
      'Order:assign-rider',
      'Order:deliver',
    ],
  },
];
