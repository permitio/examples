/**
 * What the PDP answers for each demo user, as `resource:action` pairs: the policy that
 * setup/policy.ts writes to Permit, spelled out. test/mock-pdp.test.ts keeps the two in step. The
 * mock PDP answers from this table, and the browser tests expect the dashboard to follow it.
 */
export const PDP_DECISIONS: Readonly<Record<string, readonly string[]>> = {
  'alex.smith@taskflow.com': [
    'projects:create',
    'projects:read',
    'projects:update',
    'projects:delete',
    'tasks:create',
    'tasks:read',
    'tasks:update',
    'tasks:delete',
    'teams:create',
    'teams:read',
    'teams:update',
    'teams:delete',
    'reports:create',
    'reports:read',
    'reports:update',
    'reports:delete',
    'settings:read',
    'settings:update',
  ],
  'jane.doe@taskflow.com': [
    'projects:create',
    'projects:read',
    'projects:update',
    'tasks:create',
    'tasks:read',
    'tasks:update',
    'teams:read',
    'reports:read',
  ],
  'jamie.chen@taskflow.com': [
    'projects:read',
    'tasks:create',
    'tasks:read',
    'tasks:update',
    'reports:read',
  ],
  'taylor.wong@taskflow.com': ['projects:read', 'tasks:read', 'reports:read'],
};

export const isAllowed = (user: string, action: string, resource: string): boolean =>
  (PDP_DECISIONS[user] ?? []).includes(`${resource}:${action}`);
