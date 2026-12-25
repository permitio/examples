/** The keys of the Permit Elements setup configures and the app embeds. */
export const ELEMENTS = {
  userManagement: 'account-members-management',
  accessRequest: 'wire-transfer-request',
  approvalManagement: 'wire-transfer-approval-management',
  operationApproval: 'wire-transfer-approval-request',
} as const;

export type ElementKey = (typeof ELEMENTS)[keyof typeof ELEMENTS];
