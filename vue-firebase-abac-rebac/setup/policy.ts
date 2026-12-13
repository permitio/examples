// The policy the setup script writes to Permit, as data: RBAC roles, the ABAC attributes, condition
// sets and rules of the blog post, and the Order#vendor instance role that ReBAC uses.
import type {
  ConditionSetCreate,
  ConditionSetRuleCreate,
  ResourceAttributeCreate,
  ResourceCreate,
  RoleCreate,
} from 'permitio';
import { ELIGIBLE_RIDES_FROM, FREE_DELIVERY_FROM } from '#shared/demo';
import type { Role } from '#shared/types';

const MEAL_ACTIONS = ['create', 'read', 'delete'] as const;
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
    // ABAC: the backend sends the order's cost with each check.
    attributes: { cost: { type: 'number', description: 'What the meals of the order cost' } },
    // ReBAC: an instance role. createOrder gives the meals' vendor this role on the new order.
    roles: { vendor: { name: 'Vendor', permissions: ['read', 'fulfill'] } },
  },
];

/** ABAC: an attribute of every user. The backend sends each rider's count with the check. */
export const USER_ATTRIBUTES: readonly ResourceAttributeCreate[] = [
  { key: 'number_of_rides', type: 'number', description: 'Deliveries the rider has made' },
];

/**
 * The roles and what each may do everywhere. Vendors get `fulfill` only through Order#vendor
 * (ReBAC) and riders get `deliver` only through the rules below (ABAC); an admin may do it all.
 */
export const ROLES: ReadonlyArray<RoleCreate & { key: Role; permissions: Permission[] }> = [
  { key: 'customer', name: 'Customer', permissions: ['Meal:read', 'Order:create', 'Order:read'] },
  {
    key: 'vendor',
    name: 'Vendor',
    permissions: ['Meal:create', 'Meal:read', 'Meal:delete', 'Order:read'],
  },
  { key: 'rider', name: 'Rider', permissions: ['Order:read'] },
  {
    key: 'admin',
    name: 'Admin',
    permissions: [
      'Meal:create',
      'Meal:read',
      'Meal:delete',
      'Order:create',
      'Order:read',
      'Order:fulfill',
      'Order:assign-rider',
      'Order:deliver',
    ],
  },
];

const atLeast = (attribute: string, value: number) => ({
  allOf: [{ allOf: [{ [attribute]: { 'greater-than-equals': value } }] }],
});

/** ABAC: the resource sets and the user set of the blog post, built from the attributes above. */
export const CONDITION_SETS: readonly ConditionSetCreate[] = [
  {
    key: 'free_delivery_orders',
    name: 'Free delivery orders',
    type: 'resourceset',
    resource_id: 'Order',
    conditions: atLeast('resource.cost', FREE_DELIVERY_FROM),
  },
  {
    key: 'paid_delivery_orders',
    name: 'Paid delivery orders',
    type: 'resourceset',
    resource_id: 'Order',
    conditions: {
      allOf: [{ allOf: [{ 'resource.cost': { 'less-than': FREE_DELIVERY_FROM } }] }],
    },
  },
  {
    key: 'eligible_riders',
    name: 'Eligible riders',
    type: 'userset',
    conditions: atLeast('user.number_of_rides', ELIGIBLE_RIDES_FROM),
  },
];

/**
 * ABAC: who may do what on the orders in each resource set. A role key as `user_set` grants the
 * role's holders the permission on that resource set only.
 */
export const CONDITION_SET_RULES: readonly ConditionSetRuleCreate[] = [
  {
    user_set: 'customer',
    permission: 'Order:create-with-free-delivery',
    resource_set: 'free_delivery_orders',
  },
  {
    user_set: 'admin',
    permission: 'Order:create-with-free-delivery',
    resource_set: 'free_delivery_orders',
  },
  { user_set: 'rider', permission: 'Order:deliver', resource_set: 'paid_delivery_orders' },
  {
    user_set: 'eligible_riders',
    permission: 'Order:deliver',
    resource_set: 'free_delivery_orders',
  },
];
