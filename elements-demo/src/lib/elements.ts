/** The Permit Elements setup configures and the app embeds. */
export const ELEMENTS = {
  userManagement: 'elements-demo-user-management',
  auditLogs: 'elements-demo-audit-logs',
  accessRequest: 'elements-demo-access-request',
  documentMembers: 'elements-demo-document-members',
  documentAccess: 'elements-demo-document-access',
  operationApproval: 'elements-demo-operation-approval',
  approvalManagement: 'elements-demo-approval-management',
} as const;

export type ElementKey = (typeof ELEMENTS)[keyof typeof ELEMENTS];
