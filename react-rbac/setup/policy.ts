// The policy the setup script writes to Permit, as data: the blog post's five resources and four
// roles (RBAC).
import type { ResourceCreate, RoleCreate } from 'permitio';
import type { Role } from '#app/data/users';
import { ACTIONS, RESOURCES, type Resource } from '#app/permissions';

const NAMES: Readonly<Record<Resource, string>> = {
  projects: 'Projects',
  tasks: 'Tasks',
  teams: 'Teams',
  reports: 'Reports',
  settings: 'Settings',
};

export const POLICY_RESOURCES: readonly ResourceCreate[] = RESOURCES.map((resource) => ({
  key: resource,
  name: NAMES[resource],
  actions: Object.fromEntries(ACTIONS[resource].map((action) => [action, {}])),
}));

/** `resource:action`, Permit's spelling of a permission. */
const all = (resource: Resource) => ACTIONS[resource].map((action) => `${resource}:${action}`);

/**
 * The post's table: admins may do everything; project managers create, read and update projects and
 * tasks and read teams and reports; team members read projects and reports and create, read and
 * update tasks; viewers read projects, tasks and reports. Only admins see settings.
 */
export const POLICY_ROLES: ReadonlyArray<RoleCreate & { key: Role; permissions: string[] }> = [
  {
    key: 'admin',
    name: 'Admin',
    permissions: RESOURCES.flatMap(all),
  },
  {
    key: 'project_manager',
    name: 'Project Manager',
    permissions: [
      'projects:create',
      'projects:read',
      'projects:update',
      'tasks:create',
      'tasks:read',
      'tasks:update',
      'teams:read',
      'reports:read',
    ],
  },
  {
    key: 'team_member',
    name: 'Team Member',
    permissions: ['projects:read', 'tasks:create', 'tasks:read', 'tasks:update', 'reports:read'],
  },
  {
    key: 'viewer',
    name: 'Viewer',
    permissions: ['projects:read', 'tasks:read', 'reports:read'],
  },
];
