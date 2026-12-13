/**
 * The Permit policy this example runs on, as data. `src/setup.ts` writes it to a Permit
 * environment; the app checks against it.
 *
 * Every to-do list (board) is a Permit tenant whose key is the board's ID. A user holds a role per
 * tenant, so one user can be `admin` of their own lists and `viewer` of a list someone shared.
 */
import type { ResourceCreate } from 'permitio';

export const BOARD_ACTIONS = ['read', 'update', 'delete', 'share'] as const;
export const TASK_ACTIONS = ['read', 'create', 'update', 'delete'] as const;
export type BoardAction = (typeof BOARD_ACTIONS)[number];
export type TaskAction = (typeof TASK_ACTIONS)[number];
export type Permission = `board:${BoardAction}` | `task:${TaskAction}`;

export const RESOURCES = [
  {
    key: 'board',
    name: 'Board',
    description: 'A to-do list. Each one is a tenant of its own.',
    actions: {
      read: { name: 'Read' },
      update: { name: 'Update' },
      delete: { name: 'Delete' },
      share: { name: 'Share' },
    },
  },
  {
    key: 'task',
    name: 'Task',
    description: "A task in a to-do list, in that list's tenant",
    actions: {
      read: { name: 'Read' },
      create: { name: 'Create' },
      update: { name: 'Update' },
      delete: { name: 'Delete' },
    },
  },
] as const satisfies readonly ResourceCreate[];

export const ROLES = [
  {
    key: 'admin',
    name: 'Admin',
    description: 'Owns the list: everything on it and its tasks, including sharing it',
    permissions: [
      'board:read',
      'board:update',
      'board:delete',
      'board:share',
      'task:read',
      'task:create',
      'task:update',
      'task:delete',
    ],
  },
  {
    key: 'viewer',
    name: 'Viewer',
    description: 'Sees the list and its tasks, and changes nothing',
    permissions: ['board:read', 'task:read'],
  },
] as const satisfies readonly {
  key: string;
  name: string;
  description: string;
  permissions: readonly Permission[];
}[];
export type RoleKey = (typeof ROLES)[number]['key'];

/** The role a user gets on each list they create, and on their first list. */
export const OWNER_ROLE: RoleKey = 'admin';

/** The roles a list's admin may give someone they share it with. */
export const SHARE_ROLES: readonly RoleKey[] = ['admin', 'viewer'];

export function isShareRole(value: unknown): value is RoleKey {
  return (SHARE_ROLES as readonly unknown[]).includes(value);
}

/** Whether a role grants `resource:action`, as ROLES says. */
export function roleAllows(role: string, permission: string): boolean {
  const found = ROLES.find((r) => r.key === role);
  return found !== undefined && (found.permissions as readonly string[]).includes(permission);
}
