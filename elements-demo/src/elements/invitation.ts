import permit, {
  type ApprovedUser,
  type DeploymentOptions,
  type ElementsError,
} from '@permitio/permit-js';

export interface Invitation {
  /** `invite_code` in the address of the invitation link. */
  inviteCode: string;
  /** The signed-in user's email address and JWT. */
  email: string;
  token: string;
  envId: string;
  deployment: DeploymentOptions;
}

/** Accepts the invitation as the signed-in user, who then has the role it gives. */
export function approveInvitation(invitation: Invitation): Promise<ApprovedUser> {
  const { inviteCode, email, token, envId, deployment } = invitation;
  return permit.elements.approve({ inviteCode, email, token, envId, ...deployment });
}

/** What to tell the user when `approveInvitation` rejects. */
export function invitationErrorText(error: unknown): string {
  const { code, status = 0 } = error as ElementsError;
  if (code === 'INVALID_OPTIONS') return 'This invitation link is not valid.';
  if (code === 'APPROVE_REFUSED' && status < 500) return 'Permit refused the invitation.';
  return 'We could not confirm the approval. Check the invitation before you try again.';
}
