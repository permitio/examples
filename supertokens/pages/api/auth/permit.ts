import type { NextApiRequest, NextApiResponse } from 'next';
import { describeError } from '#lib/errors';
import { permit } from '#lib/permit';
import { CARD, isAction, TENANT } from '#lib/policy';
import { sessionUserId } from '#lib/supertokens';

/**
 * POST { action, resource }: asks the PDP whether the signed-in user may do `action` on `resource`
 * in the `SuperTokens` tenant. 200 when Permit allows it, 403 when it denies it.
 */
export default async function permissionCheck(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ message: 'Use POST.' });
    return;
  }
  const userId = await sessionUserId(req, res);
  if (userId === undefined) return;

  const { action, resource } = (req.body ?? {}) as { action?: unknown; resource?: unknown };
  if (!isAction(action) || resource !== CARD) {
    res.status(400).json({
      message: `Send { "action": "view-personal-info" | "view-gpg-key", "resource": "${CARD}" }.`,
    });
    return;
  }

  let permitted: boolean;
  try {
    // Permit check: may this user do the action on the card, in the SuperTokens tenant?
    permitted = await permit().check(userId, action, { type: resource, tenant: TENANT });
  } catch (error) {
    console.error(`Permission check failed: ${describeError(error)}`);
    res.status(502).json({ message: 'Could not reach the Permit PDP. See the app log.' });
    return;
  }

  const message = permitted
    ? `${userId} is PERMITTED to ${action} on ${resource}.`
    : `${userId} is NOT PERMITTED to ${action} on ${resource}`;
  console.info(message);
  res.status(permitted ? 200 : 403).json({ permitted, message });
}
