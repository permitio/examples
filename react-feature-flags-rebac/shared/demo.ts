import type { Category, CategoryRole, Document } from '#shared/types';

/** The tenant every check, instance and role assignment uses. Every Permit environment has it. */
export const TENANT = 'default';

/** The categories the app has. They are fixed: the demo creates documents, not categories. */
export const CATEGORIES: readonly Category[] = [
  { id: 'finance', name: 'Finance Documents' },
  { id: 'hr', name: 'HR Documents' },
];

/** The documents the app starts with. The setup script makes their category their parent. */
export const SEED_DOCUMENTS: readonly Document[] = [
  {
    id: 'budget_report',
    name: 'Budget Report 2024',
    categoryId: 'finance',
    content: 'Budget details for 2024: revenue, costs and the plan for each quarter.',
  },
  {
    id: 'marketing_expense',
    name: 'Marketing Expenses Q1',
    categoryId: 'finance',
    content: 'Marketing expense details for the first quarter, by campaign.',
  },
  {
    id: 'salary_report',
    name: 'Employee Salaries',
    categoryId: 'hr',
    content: 'Salary information for every team.',
  },
];

export interface DemoUser {
  key: string;
  name: string;
  /** The user's roles when the setup script has run, as `CategoryId: Role`. */
  startingRoles: Readonly<Record<string, CategoryRole>>;
}

/**
 * The people the user switcher offers. The app has no sign-in: in a real app the user comes from
 * your authentication (the original demo used Clerk).
 */
export const DEMO_USERS: readonly DemoUser[] = [
  {
    key: 'admin@example.com',
    name: 'Ada Admin',
    startingRoles: { finance: 'Admin', hr: 'Admin' },
  },
  { key: 'lisa@example.com', name: 'Lisa Editor', startingRoles: { finance: 'Editor' } },
  { key: 'emma@example.com', name: 'Emma Viewer', startingRoles: { hr: 'Viewer' } },
  { key: 'john@example.com', name: 'John Newcomer', startingRoles: {} },
];

export const isDemoUser = (key: string): boolean => DEMO_USERS.some((user) => user.key === key);
