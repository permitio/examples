/**
 * The Permit policy this example runs on, as data. `src/setup.ts` writes it to a Permit
 * environment; the app checks against it.
 */
import type { ResourceCreate } from 'permitio';

/** The resource the app protects. Each ticket is an instance of it, in its company's tenant. */
export const TICKET = 'Ticket';

export const TICKET_ACTIONS = ['create', 'read', 'update', 'delete'] as const;
export type TicketAction = (typeof TICKET_ACTIONS)[number];

export const TICKET_RESOURCE = {
  key: TICKET,
  name: 'Ticket',
  description: "A support ticket, in its company's tenant",
  actions: {
    create: { name: 'Create' },
    read: { name: 'Read' },
    update: { name: 'Update' },
    delete: { name: 'Delete' },
  },
} as const satisfies ResourceCreate & { actions: Record<TicketAction, object> };

/**
 * The top-level roles. A user holds them per tenant, so one user can be admin in one company and
 * customer in another.
 */
export const ROLES = [
  {
    key: 'admin',
    name: 'Admin',
    description: "Manages the company's tickets and members",
    permissions: ['Ticket:create', 'Ticket:read', 'Ticket:update', 'Ticket:delete'],
  },
  {
    key: 'agent',
    name: 'Agent',
    description: "Creates, reads and answers the company's tickets",
    permissions: ['Ticket:create', 'Ticket:read', 'Ticket:update'],
  },
  {
    key: 'customer',
    name: 'Customer',
    description: 'Creates tickets; reads only the ones it created (through Ticket#viewer)',
    permissions: ['Ticket:create'],
  },
  {
    key: 'viewer',
    name: 'Viewer',
    description: 'Given to every user at sign-up and in each company it creates; grants nothing',
    permissions: [],
  },
] as const satisfies readonly {
  key: string;
  name: string;
  description: string;
  permissions: readonly `Ticket:${TicketAction}`[];
}[];
export type RoleKey = (typeof ROLES)[number]['key'];

/** The instance role a ticket's creator gets on it: `Ticket#viewer`, which may read that ticket. */
export const TICKET_VIEWER = {
  key: 'viewer',
  name: 'Viewer',
  description: 'May read this one ticket. Its creator gets it.',
  permissions: ['read'],
} as const satisfies {
  key: string;
  name: string;
  description: string;
  permissions: readonly TicketAction[];
};

/** The roles a company admin may give a new member. */
export const MEMBER_ROLES = ['agent', 'customer'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export function isMemberRole(value: unknown): value is MemberRole {
  return (MEMBER_ROLES as readonly unknown[]).includes(value);
}

/** Every user is in this tenant from sign-up, with the `viewer` role, as in the blog post. */
export const DEFAULT_TENANT = 'default';

/** Whether a top-level role may take an action on tickets, as ROLES says. */
export function roleAllows(role: string, action: string): boolean {
  const found = ROLES.find((r) => r.key === role);
  return (
    found !== undefined && (found.permissions as readonly string[]).includes(`Ticket:${action}`)
  );
}

/** Whether the ticket instance role may take an action on its ticket. */
export function instanceRoleAllows(role: string, action: string): boolean {
  return (
    role === TICKET_VIEWER.key && (TICKET_VIEWER.permissions as readonly string[]).includes(action)
  );
}
