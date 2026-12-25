/** The demo's pages, one for each kind of Permit Element. */
export const PAGES = {
  userManagement: {
    href: '/user-management',
    title: 'User Management',
    description:
      'Lets your users manage the members of their tenant and their roles, within the ' +
      'permission levels you set.',
  },
  auditLogs: {
    href: '/audit-logs',
    title: 'Audit Logs',
    description: 'Shows the PDP’s decisions in the tenant: who asked to do what, and the answer.',
  },
  accessRequest: {
    href: '/access-request',
    title: 'Access Request',
    description:
      'Lets a user ask for a role. The request shows up in the User Management element, where ' +
      'an admin approves or denies it.',
  },
  operationApproval: {
    href: '/operation-approval',
    title: 'Operation Approval',
    description:
      'Lets a user ask for one operation, here to delete a document. An admin of the tenant ' +
      'decides in the Approval Management element.',
  },
  approvalManagement: {
    href: '/approval-management',
    title: 'Approval Management',
    description: 'Lists the operations that wait for the user’s decision, to approve or deny.',
  },
} as const satisfies Record<string, { href: string; title: string; description: string }>;

export type PageKey = keyof typeof PAGES;
export const PAGE_KEYS = Object.keys(PAGES) as PageKey[];
