// The demo users. The app has no sign-in: the header's user picker chooses one of them, and the
// setup script creates each in Permit with its role. In a real app, users come from your backend.
export type Role = 'admin' | 'project_manager' | 'team_member' | 'viewer';

export interface UserProps {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export const users: readonly UserProps[] = [
  {
    id: 'alex.smith@taskflow.com',
    name: 'Alex Smith',
    role: 'admin',
    email: 'alex.smith@taskflow.com',
  },
  {
    id: 'jane.doe@taskflow.com',
    name: 'Jane Doe',
    role: 'project_manager',
    email: 'jane.doe@taskflow.com',
  },
  {
    id: 'jamie.chen@taskflow.com',
    name: 'Jamie Chen',
    role: 'team_member',
    email: 'jamie.chen@taskflow.com',
  },
  {
    id: 'taylor.wong@taskflow.com',
    name: 'Taylor Wong',
    role: 'viewer',
    email: 'taylor.wong@taskflow.com',
  },
];

/** "project_manager" as "Project Manager". */
export const roleLabel = (role: Role): string =>
  role
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
