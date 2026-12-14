/**
 * The demo's rows and users. Setup writes the rows to Postgres and the same keys to Permit as
 * resource instances (src/policy.ts), so a row's id is its instance key.
 */

export interface Region {
  id: string;
  name: string;
}

export interface Account {
  id: string;
  name: string;
  regionId: string;
}

export interface Deal {
  id: string;
  name: string;
  period: string;
  /** In US dollars. */
  price: number;
  /** In percent. */
  discount: number;
  accountId: string;
}

/** A role a demo user holds on one region or account. */
export interface Grant {
  role: 'rep' | 'analyst' | 'manager';
  on: `region:${string}` | `account:${string}`;
}

export interface DemoUser {
  key: string;
  title: string;
  /** What the user holds, in words, for the page. */
  summary: string;
  grants: Grant[];
}

export const REGIONS: Region[] = [
  { id: 'emea', name: 'EMEA' },
  { id: 'americas', name: 'Americas' },
];

export const ACCOUNTS: Account[] = [
  { id: 'alder', name: 'Alder Foods', regionId: 'emea' },
  { id: 'birch', name: 'Birch Logistics', regionId: 'emea' },
  { id: 'cedar', name: 'Cedar Health', regionId: 'americas' },
  { id: 'dune', name: 'Dune Retail', regionId: 'americas' },
];

export const DEALS: Deal[] = [
  {
    id: 'alder-annual',
    name: 'Annual supply',
    period: '2027',
    price: 210_000,
    discount: 18,
    accountId: 'alder',
  },
  {
    id: 'alder-spring',
    name: 'Spring restock',
    period: '2027 Q1',
    price: 48_000,
    discount: 12,
    accountId: 'alder',
  },
  {
    id: 'birch-fleet',
    name: 'Fleet tracking',
    period: '2027 Q2',
    price: 75_000,
    discount: 8,
    accountId: 'birch',
  },
  {
    id: 'cedar-clinics',
    name: 'Clinic rollout',
    period: '2027 H1',
    price: 132_000,
    discount: 15,
    accountId: 'cedar',
  },
  {
    id: 'dune-holiday',
    name: 'Holiday promotion',
    period: '2026 Q4',
    price: 56_000,
    discount: 22,
    accountId: 'dune',
  },
];

export const DEMO_USERS: DemoUser[] = [
  {
    key: 'analyst@example.com',
    title: 'Pricing analyst',
    summary: 'analyst in EMEA and the Americas',
    grants: [
      { role: 'analyst', on: 'region:emea' },
      { role: 'analyst', on: 'region:americas' },
    ],
  },
  {
    key: 'manager@example.com',
    title: 'Account manager',
    summary: 'rep in EMEA, manager of Alder Foods',
    grants: [
      { role: 'rep', on: 'region:emea' },
      { role: 'manager', on: 'account:alder' },
    ],
  },
  {
    key: 'rep@example.com',
    title: 'Sales rep',
    summary: 'rep in the Americas',
    grants: [{ role: 'rep', on: 'region:americas' }],
  },
  {
    key: 'guest@example.com',
    title: 'Guest',
    summary: 'no role anywhere',
    grants: [],
  },
];

/** The demo user with this key, if there is one. */
export function findDemoUser(key: string): DemoUser | undefined {
  return DEMO_USERS.find((user) => user.key === key);
}
