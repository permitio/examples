import type { NextApiRequest, NextApiResponse } from 'next';
import { describeError } from '#lib/errors';
import { permit } from '#lib/permit';
import { CARD, DEMO_GPG_KEY, TENANT } from '#lib/policy';
import { sessionUserId } from '#lib/supertokens';

/** GET: the card's GPG key, for users whose role may `view-gpg-key` on `card`. */
export default async function gpgKey(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ message: 'Use GET.' });
    return;
  }
  const userId = await sessionUserId(req, res);
  if (userId === undefined) return;

  let permitted: boolean;
  try {
    // Permit check: may this user read the card's GPG key?
    permitted = await permit().check(userId, 'view-gpg-key', { type: CARD, tenant: TENANT });
  } catch (error) {
    console.error(`Permission check failed: ${describeError(error)}`);
    res.status(502).json({ message: 'Could not reach the Permit PDP. See the app log.' });
    return;
  }
  if (!permitted) {
    res.status(403).json({ message: `${userId} is NOT PERMITTED to view-gpg-key on ${CARD}` });
    return;
  }
  res.status(200).json({ gpg: DEMO_GPG_KEY });
}
