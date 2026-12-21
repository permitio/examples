/**
 * The PDP answers the mock Permit gives in the visual test: every question the API routes ask while
 * the test runs, with the answer the policy in lib/policy.ts gives in the demo's starting state.
 * Running the test against a stack with a real PDP (see the README) checks them.
 */

export interface Question {
  user: string;
  action: string;
  /** A resource instance (`key`), a resource type, or a plan matched on its `owner` attribute. */
  resource: { type: string; key?: string; owner?: string };
}

export interface Decision extends Question {
  allow: boolean;
  because: string;
}

/** `user action type:key`, or `user action type[owner=...]` for an attribute check. */
export function decisionKey({ user, action, resource }: Question): string {
  const { type, key, owner } = resource;
  const target =
    key !== undefined ? `${type}:${key}` : owner !== undefined ? `${type}[owner=${owner}]` : type;
  return `${user} ${action} ${target}`;
}

const ALBUS = 'albus@pink.mobile';
const SIRIUS = 'sirius@pink.mobile';
const LUNA = 'luna@pink.mobile';
const HARRY = 'harry@potter.io';
const HERMIONE = 'hermione@granger.app';
const RON = 'ron@weasley.me';

const account = (key: string) => ({ type: 'account', key });
const plan = (key: string) => ({ type: 'plan', key });
const ownedPlan = (owner: string) => ({ type: 'plan', owner });

export const decisions: readonly Decision[] = [
  {
    user: ALBUS,
    action: 'list',
    resource: { type: 'representatives' },
    allow: true,
    because: 'manager',
  },
  {
    user: ALBUS,
    action: 'assign',
    resource: { type: 'representatives' },
    allow: true,
    because: 'manager',
  },
  { user: ALBUS, action: 'list', resource: { type: 'users' }, allow: true, because: 'manager' },
  {
    user: SIRIUS,
    action: 'list',
    resource: { type: 'users' },
    allow: true,
    because: 'representative',
  },
  {
    user: LUNA,
    action: 'list',
    resource: { type: 'users' },
    allow: true,
    because: 'representative',
  },
  {
    user: SIRIUS,
    action: 'list',
    resource: { type: 'representatives' },
    allow: false,
    because: 'the representative role cannot list representatives',
  },
  {
    user: SIRIUS,
    action: 'assign',
    resource: { type: 'representatives' },
    allow: false,
    because: 'the representative role cannot assign representatives',
  },
  {
    user: HARRY,
    action: 'list',
    resource: { type: 'users' },
    allow: false,
    because: 'no tenant role',
  },
  { user: HARRY, action: 'manage', resource: account('harry'), allow: true, because: 'owner' },
  { user: RON, action: 'manage', resource: account('ron'), allow: true, because: 'owner' },
  {
    user: HERMIONE,
    action: 'manage',
    resource: account('hermione'),
    allow: false,
    because: 'Hermione owns no account',
  },
  { user: SIRIUS, action: 'view', resource: account('harry'), allow: true, because: 'editor' },
  { user: SIRIUS, action: 'view', resource: account('ron'), allow: false, because: 'not assigned' },
  {
    user: SIRIUS,
    action: 'view',
    resource: account('hermione'),
    allow: false,
    because: 'not assigned',
  },
  { user: LUNA, action: 'view', resource: account('ron'), allow: true, because: 'editor' },
  { user: LUNA, action: 'view', resource: account('harry'), allow: false, because: 'not assigned' },
  {
    user: SIRIUS,
    action: 'change',
    resource: plan('harry'),
    allow: true,
    because: 'plan#editor from account#editor through parent',
  },
  {
    user: LUNA,
    action: 'change',
    resource: plan('ron'),
    allow: true,
    because: 'plan#editor from account#editor through parent',
  },
  {
    user: HARRY,
    action: 'change',
    resource: ownedPlan(HARRY),
    allow: true,
    because: 'active user, owned plan',
  },
  {
    user: HERMIONE,
    action: 'change',
    resource: ownedPlan(HERMIONE),
    allow: true,
    because: 'active user, owned plan',
  },
  {
    user: RON,
    action: 'change',
    resource: ownedPlan(RON),
    allow: false,
    because: 'Ron is blocked',
  },
];
