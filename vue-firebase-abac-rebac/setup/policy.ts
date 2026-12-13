// The policy the setup script writes to Permit, as data: the roles of the RBAC post (RBAC), then
// the ABAC and ReBAC rules that the blog post "Implementing Authentication and Authorization in
// Vue" adds in the Permit console.
import type {
  ConditionSetCreate,
  ConditionSetRuleCreate,
  Permit,
  ResourceCreate,
  RoleCreate,
} from 'permitio';
import { ELIGIBLE_RIDER_RIDES, FREE_DELIVERY_FROM, type Role } from '#shared/types';

/** permitio does not export this one by name. */
type ResourceRoleCreate = Parameters<Permit['api']['resourceRoles']['create']>[1];

/**
 * Permit suggests these four for a new resource. The app has no meal editing, so `update` is
 * unused.
 */
const MEAL_ACTIONS = ['create', 'read', 'update', 'delete'] as const;
const ORDER_ACTIONS = [
  'create',
  'read',
  'fulfill',
  'assign-rider',
  'deliver',
  'create-with-free-delivery',
] as const;

type Permission =
  | `Meal:${(typeof MEAL_ACTIONS)[number]}`
  | `Order:${(typeof ORDER_ACTIONS)[number]}`;

const actions = (keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, {}]));

export const RESOURCES: readonly ResourceCreate[] = [
  { key: 'Meal', name: 'Meal', actions: actions(MEAL_ACTIONS) },
  {
    key: 'Order',
    name: 'Order',
    actions: actions(ORDER_ACTIONS),
    attributes: { cost: { type: 'number', description: 'The order total before delivery' } },
  },
];

/** User attributes live on Permit's built-in `__user` resource. */
export const USER_RESOURCE = '__user';
export const USER_ATTRIBUTES = [
  { key: 'number_of_rides', type: 'number', description: 'Deliveries the rider has made' },
] as const;

/**
 * Tenant roles (RBAC). Vendors get no `fulfill` here: a vendor may fulfill only the orders of its
 * own meals (the `Order#Vendor` instance role below). Riders get no `deliver`: the ABAC rules below
 * decide it from the order's cost and the rider's rides. An admin may do everything except take
 * free delivery on any order, which only the cost rule grants.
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
    permissions: ['Meal:read', 'Meal:create', 'Meal:update', 'Meal:delete', 'Order:read'],
  },
  { key: 'rider', name: 'Rider', permissions: ['Meal:read', 'Order:read'] },
  {
    key: 'admin',
    name: 'Admin',
    permissions: [
      ...MEAL_ACTIONS.map((action) => `Meal:${action}` as const),
      'Order:create',
      'Order:read',
      'Order:fulfill',
      'Order:assign-rider',
      'Order:deliver',
    ],
  },
];

/**
 * The instance role on one order (ReBAC). The backend gives the vendor of an order's meals
 * `Order#Vendor` on that order when the order is placed.
 */
export const ORDER_ROLES: readonly ResourceRoleCreate[] = [
  { key: 'Vendor', name: 'Vendor', permissions: ['fulfill', 'read'] },
];

const costAtLeast = { 'greater-than-equals': FREE_DELIVERY_FROM };
const costBelow = { 'less-than': FREE_DELIVERY_FROM };

/** Condition sets (ABAC): orders by cost, and riders with enough rides. */
export const CONDITION_SETS: readonly ConditionSetCreate[] = [
  {
    key: 'free_delivery_orders',
    name: `Orders of ${FREE_DELIVERY_FROM} or more`,
    type: 'resourceset',
    resource_id: 'Order',
    conditions: { allOf: [{ allOf: [{ 'resource.cost': costAtLeast }] }] },
  },
  {
    key: 'paid_delivery_orders',
    name: `Orders under ${FREE_DELIVERY_FROM}`,
    type: 'resourceset',
    resource_id: 'Order',
    conditions: { allOf: [{ allOf: [{ 'resource.cost': costBelow }] }] },
  },
  {
    key: 'eligible_riders',
    name: `Riders with ${ELIGIBLE_RIDER_RIDES} or more rides`,
    type: 'userset',
    conditions: {
      allOf: [
        { allOf: [{ 'user.number_of_rides': { 'greater-than-equals': ELIGIBLE_RIDER_RIDES } }] },
      ],
    },
  },
];

/**
 * ABAC rules. `is_role` grants a tenant role's permission on a resource set, as the Policy Editor
 * does when you tick a role's box under a resource set.
 */
export const CONDITION_SET_RULES: readonly ConditionSetRuleCreate[] = [
  {
    user_set: 'customer',
    is_role: true,
    permission: 'Order:create-with-free-delivery',
    resource_set: 'free_delivery_orders',
  },
  {
    user_set: 'admin',
    is_role: true,
    permission: 'Order:create-with-free-delivery',
    resource_set: 'free_delivery_orders',
  },
  {
    user_set: 'rider',
    is_role: true,
    permission: 'Order:deliver',
    resource_set: 'paid_delivery_orders',
  },
  {
    user_set: 'eligible_riders',
    permission: 'Order:deliver',
    resource_set: 'free_delivery_orders',
  },
];
