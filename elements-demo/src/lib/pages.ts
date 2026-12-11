import { ELEMENTS, type ElementKey } from '@/lib/elements';

/** The demo's pages, one per Permit Element. */
export const PAGES = {
  userManagement: {
    href: '/user-management',
    title: 'User Management',
    description:
      'Lets your users manage the members of their tenant and their roles, within the ' +
      'permission levels you set.',
    element: ELEMENTS.userManagement,
  },
  auditLogs: {
    href: '/audit-logs',
    title: 'Audit Logs',
    description: 'Shows the PDP’s decisions in the tenant: who asked to do what, and the answer.',
    element: ELEMENTS.auditLogs,
  },
  accessRequest: {
    href: '/access-request',
    title: 'Access Request',
    description:
      'Lets a user ask for a role. The request shows up in the User Management element, where ' +
      'an admin approves or denies it.',
    element: ELEMENTS.accessRequest,
  },
} as const satisfies Record<
  string,
  { href: string; title: string; description: string; element: ElementKey }
>;

export type PageKey = keyof typeof PAGES;
export const PAGE_KEYS = Object.keys(PAGES) as PageKey[];
