/**
 * The Permit policy this example writes, as data. `src/setup.ts` writes it to a Permit environment,
 * and the PDP that environment runs then holds the Rego that `src/export.ts` saves to `policy/`.
 * The roles are RBAC; the user sets, resource sets and their rules are ABAC, and they are what
 * Permit generates the Rego in `policy/permit/generated/` from.
 */
import type { ResourceAttributeCreate, ResourceCreate, RoleCreate } from 'permitio';

export const RESOURCE_KEY = 'document';

export const ACTIONS = ['read', 'update', 'approve', 'delete'] as const;
export type Action = (typeof ACTIONS)[number];

export const DOCUMENT = {
  key: RESOURCE_KEY,
  name: 'Document',
  description: 'A business document, such as an invoice or a contract',
  actions: { read: {}, update: {}, approve: {}, delete: {} },
  attributes: {
    status: { type: 'string', description: 'draft, in_review or final' },
    amount: { type: 'number', description: 'The amount the document is about, in dollars' },
  },
} as const satisfies ResourceCreate & { actions: Record<Action, object> };

/** Attributes of Permit's built-in `__user` resource: every user can have them. */
export const USER_ATTRIBUTES = [
  { key: 'department', type: 'string', description: 'The department the user works in' },
  { key: 'level', type: 'number', description: 'The user’s seniority, from 1 to 5' },
] as const satisfies readonly (ResourceAttributeCreate & { key: string })[];

const permissions = (...actions: Action[]): string[] =>
  actions.map((action) => `${RESOURCE_KEY}:${action}`);

/** RBAC: each role's permissions hold in every tenant the user has the role in. */
export const ROLES = [
  {
    key: 'viewer',
    name: 'Viewer',
    description: 'Reads documents',
    permissions: permissions('read'),
  },
  {
    key: 'editor',
    name: 'Editor',
    description: 'Reads and edits documents',
    permissions: permissions('read', 'update'),
  },
  {
    key: 'admin',
    name: 'Admin',
    description: 'Does anything with a document',
    permissions: permissions(...ACTIONS),
  },
] as const satisfies readonly (RoleCreate & { permissions: string[] })[];

/** A condition set as setup writes it: every field it sends is filled in. */
export interface ConditionSetSpec {
  key: string;
  name: string;
  description: string;
  type: 'userset' | 'resourceset';
  conditions: object;
}

/** ABAC user sets: users whose attributes match the conditions. */
export const USER_SETS = [
  {
    key: 'finance_team',
    name: 'Finance team',
    description: 'Users in the finance department',
    type: 'userset',
    conditions: { allOf: [{ allOf: [{ 'user.department': { equals: 'finance' } }] }] },
  },
  {
    key: 'senior_staff',
    name: 'Senior staff',
    description: 'Users at level 3 or above',
    type: 'userset',
    conditions: { allOf: [{ allOf: [{ 'user.level': { 'greater-than-equals': 3 } }] }] },
  },
] as const satisfies readonly ConditionSetSpec[];

/** ABAC resource sets: documents whose attributes match the conditions. */
export const RESOURCE_SETS = [
  {
    key: 'draft_documents',
    name: 'Draft documents',
    description: 'Documents whose status is draft',
    type: 'resourceset',
    conditions: { allOf: [{ allOf: [{ 'resource.status': { equals: 'draft' } }] }] },
  },
  {
    key: 'high_value_documents',
    name: 'High-value documents',
    description: 'Documents about more than 10,000 dollars',
    type: 'resourceset',
    conditions: { allOf: [{ allOf: [{ 'resource.amount': { 'greater-than': 10_000 } }] }] },
  },
] as const satisfies readonly ConditionSetSpec[];

export type UserSetKey = (typeof USER_SETS)[number]['key'];
export type ResourceSetKey = (typeof RESOURCE_SETS)[number]['key'];

export interface ConditionSetRule {
  userSet: UserSetKey;
  action: Action;
  resourceSet: ResourceSetKey;
}

/** ABAC rules: a user in the user set may do the action on a document in the resource set. */
export const RULES = [
  { userSet: 'finance_team', action: 'update', resourceSet: 'draft_documents' },
  { userSet: 'finance_team', action: 'read', resourceSet: 'high_value_documents' },
  { userSet: 'senior_staff', action: 'approve', resourceSet: 'high_value_documents' },
] as const satisfies readonly ConditionSetRule[];

/** Every demo user and every check below is in this tenant, which every environment has. */
export const TENANT = 'default';

export interface DemoUser {
  key: string;
  email: string;
  role: (typeof ROLES)[number]['key'];
  attributes: { department: string; level: number };
}

export const USERS = [
  {
    key: 'alice@example.com',
    email: 'alice@example.com',
    role: 'viewer',
    attributes: { department: 'finance', level: 1 },
  },
  {
    key: 'bob@example.com',
    email: 'bob@example.com',
    role: 'editor',
    attributes: { department: 'engineering', level: 4 },
  },
  {
    key: 'carol@example.com',
    email: 'carol@example.com',
    role: 'admin',
    attributes: { department: 'operations', level: 2 },
  },
] as const satisfies readonly DemoUser[];

export interface ExpectedDecision {
  user: string;
  action: Action;
  document: { status: string; amount: number };
  allowed: boolean;
  /** Which part of the policy decides it. */
  why: string;
}

const DRAFT = { status: 'draft', amount: 500 };
const FINAL = { status: 'final', amount: 500 };
const HIGH_VALUE = { status: 'in_review', amount: 25_000 };

/**
 * How the PDP decides some checks once it has the policy. The export waits until the PDP answers
 * all of them this way, and `test/policy_test.rego` asks the exported Rego the same questions.
 */
export const EXPECTED_DECISIONS: readonly ExpectedDecision[] = [
  { user: 'alice@example.com', action: 'read', document: FINAL, allowed: true, why: 'viewer' },
  {
    user: 'alice@example.com',
    action: 'update',
    document: DRAFT,
    allowed: true,
    why: 'finance_team may update draft_documents',
  },
  {
    user: 'alice@example.com',
    action: 'update',
    document: FINAL,
    allowed: false,
    why: 'viewer, and the document is no draft',
  },
  {
    user: 'alice@example.com',
    action: 'approve',
    document: HIGH_VALUE,
    allowed: false,
    why: 'level 1 is not senior_staff',
  },
  { user: 'bob@example.com', action: 'update', document: FINAL, allowed: true, why: 'editor' },
  {
    user: 'bob@example.com',
    action: 'approve',
    document: HIGH_VALUE,
    allowed: true,
    why: 'senior_staff may approve high_value_documents',
  },
  {
    user: 'bob@example.com',
    action: 'approve',
    document: DRAFT,
    allowed: false,
    why: 'the amount is not above 10,000',
  },
  { user: 'bob@example.com', action: 'delete', document: DRAFT, allowed: false, why: 'editor' },
  { user: 'carol@example.com', action: 'delete', document: FINAL, allowed: true, why: 'admin' },
  {
    user: 'unknown@example.com',
    action: 'read',
    document: FINAL,
    allowed: false,
    why: 'not a Permit user',
  },
];
