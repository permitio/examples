import type { User } from '@auth0/nextjs-auth0/types';
import { ROLES_CLAIM } from '@/lib/config';

export type Role = 'admin' | 'manager' | 'viewer';

export interface Persona {
  role: Role;
  user: User;
}

function persona(role: Role, name: string): Persona {
  return {
    role,
    user: {
      sub: `auth0|e2e-${role}`,
      name,
      email: `${role}@example.com`,
      [ROLES_CLAIM]: [role],
    },
  };
}

/** One signed-in user per role of scripts/policy.ts. The mock PDP knows them by `sub`. */
export const PERSONAS: readonly Persona[] = [
  persona('admin', 'Ada Admin'),
  persona('manager', 'Max Manager'),
  persona('viewer', 'Vic Viewer'),
];
