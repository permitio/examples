/** The Permit Elements setup configures and the app embeds, by page. */
export const ELEMENTS = {
  userManagement: 'elements-demo-user-management',
  auditLogs: 'elements-demo-audit-logs',
  accessRequest: 'elements-demo-access-request',
} as const;

export type ElementKey = (typeof ELEMENTS)[keyof typeof ELEMENTS];
