// What the app asks Permit about: every action on every resource the dashboard shows. The browser
// (app/usePermissions.ts), the permission service's tests and the mock PDP share this list.

/** The tenant the setup script assigns the roles in. Every Permit environment starts with it. */
export const TENANT = 'default';

export const RESOURCES = ['projects', 'tasks', 'teams', 'reports', 'settings'] as const;
export type Resource = (typeof RESOURCES)[number];

const CRUD = ['create', 'read', 'update', 'delete'] as const;

/** The actions of each resource. Settings can be read and updated, not created or deleted. */
export const ACTIONS: Readonly<Record<Resource, readonly string[]>> = {
  projects: CRUD,
  tasks: CRUD,
  teams: CRUD,
  reports: CRUD,
  settings: ['read', 'update'],
};

export interface ActionResource {
  action: string;
  resource: Resource;
}

/** Every check the dashboard needs, in the order the bulk request sends them. */
export const CHECKS: readonly ActionResource[] = RESOURCES.flatMap((resource) =>
  ACTIONS[resource].map((action) => ({ action, resource })),
);

/** The answers, keyed `action:resource` (for example `create:projects`). */
export type Permissions = Readonly<Record<string, boolean>>;

export const permissionKey = ({ action, resource }: ActionResource): string =>
  `${action}:${resource}`;
