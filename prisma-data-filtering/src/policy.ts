import type { ResourceCreate } from 'permitio';
import { ACCOUNTS, DEALS, DEMO_USERS, REGIONS } from '#src/demo-data';

/**
 * The Permit policy, in ReBAC: users hold roles on regions and accounts, and Permit derives their
 * roles on the accounts and deals below them. A `rep` reads; an `analyst` and a `manager` also read
 * prices and discounts. Setup writes it (src/write-policy.ts), and the stand-in PDP of the tests
 * evaluates it (e2e/permit-model.ts).
 */

export const TENANT = 'default';

/** The relation from a resource to the one above it: a region is the parent of its accounts. */
export const PARENT = 'parent' as const;

/** The Prisma fields that are masked, and the Permit action on a deal that allows reading each. */
export const MASKED_DEAL_FIELDS = { price: 'read_price', discount: 'read_discount' } as const;

export interface RoleDefinition {
  name: string;
  /** Actions on this resource. */
  permissions: string[];
  /** Whoever holds this role on the parent resource holds the role here too. */
  derivedFrom?: string;
}

export interface ResourceDefinition {
  key: string;
  name: string;
  actions: Record<string, string>;
  /** The resource type above this one, linked by the `parent` relation. */
  parent?: string;
  roles: Record<string, RoleDefinition>;
}

/** In creation order: each resource's derived roles refer to the roles of the one above it. */
export const POLICY: ResourceDefinition[] = [
  {
    key: 'region',
    name: 'Region',
    actions: { read: 'Read' },
    roles: {
      rep: { name: 'Rep', permissions: ['read'] },
      analyst: { name: 'Analyst', permissions: ['read'] },
    },
  },
  {
    key: 'account',
    name: 'Account',
    actions: { read: 'Read' },
    parent: 'region',
    roles: {
      rep: { name: 'Rep', permissions: ['read'], derivedFrom: 'rep' },
      analyst: { name: 'Analyst', permissions: ['read'], derivedFrom: 'analyst' },
      manager: { name: 'Manager', permissions: ['read'] },
    },
  },
  {
    key: 'deal',
    name: 'Deal',
    actions: { read: 'Read', read_price: 'Read price', read_discount: 'Read discount' },
    parent: 'account',
    roles: {
      rep: { name: 'Rep', permissions: ['read'], derivedFrom: 'rep' },
      analyst: {
        name: 'Analyst',
        permissions: ['read', 'read_price', 'read_discount'],
        derivedFrom: 'analyst',
      },
      manager: {
        name: 'Manager',
        permissions: ['read', 'read_price', 'read_discount'],
        derivedFrom: 'manager',
      },
    },
  },
];

/** A resource definition as Permit's API takes it. */
export function toResourceCreate(resource: ResourceDefinition): ResourceCreate {
  const { parent } = resource;
  const roles = Object.fromEntries(
    Object.entries(resource.roles).map(([key, { name, permissions, derivedFrom }]) => [
      key,
      {
        name,
        permissions,
        ...(derivedFrom === undefined || parent === undefined
          ? {}
          : {
              granted_to: {
                users_with_role: [
                  { role: derivedFrom, on_resource: parent, linked_by_relation: PARENT },
                ],
              },
            }),
      },
    ]),
  );
  return {
    key: resource.key,
    name: resource.name,
    actions: Object.fromEntries(Object.entries(resource.actions).map(([k, name]) => [k, { name }])),
    roles,
    ...(parent === undefined ? {} : { relations: { [PARENT]: parent } }),
  };
}

export interface Instance {
  resource: string;
  key: string;
}

export interface Tuple {
  subject: string;
  relation: typeof PARENT;
  object: string;
}

export interface Assignment {
  user: string;
  role: string;
  resource_instance: string;
}

/** Every region, account and deal row, as a resource instance with the same key. */
export const INSTANCES: Instance[] = [
  ...REGIONS.map(({ id }) => ({ resource: 'region', key: id })),
  ...ACCOUNTS.map(({ id }) => ({ resource: 'account', key: id })),
  ...DEALS.map(({ id }) => ({ resource: 'deal', key: id })),
];

/** A region is the parent of its accounts, and an account of its deals. */
export const TUPLES: Tuple[] = [
  ...ACCOUNTS.map(({ id, regionId }) => ({
    subject: `region:${regionId}`,
    relation: PARENT,
    object: `account:${id}`,
  })),
  ...DEALS.map(({ id, accountId }) => ({
    subject: `account:${accountId}`,
    relation: PARENT,
    object: `deal:${id}`,
  })),
];

/** The demo users' roles, each on one region or account. */
export const ASSIGNMENTS: Assignment[] = DEMO_USERS.flatMap(({ key, grants }) =>
  grants.map(({ role, on }) => ({ user: key, role, resource_instance: on })),
);
