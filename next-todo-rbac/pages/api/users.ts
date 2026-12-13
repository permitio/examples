import type { NextApiRequest, NextApiResponse } from 'next';
import { describePermitError, getPermit } from '@/lib/permit';
import { type AppUser, type PermitUser, toAppUsers } from '@/lib/users';

type Message = { message: string };

/** The users of the Permit environment, for the "Choose User" picker. */
export default async function users(
  req: NextApiRequest,
  res: NextApiResponse<AppUser[] | Message>,
) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ message: 'method not allowed' });
    return;
  }
  const found: PermitUser[] = [];
  try {
    // Permit read: api.users.list pages through the environment's users, 100 at a time.
    for (let page = 1; ; page += 1) {
      const result = await getPermit().api.users.list({ page, perPage: 100 });
      found.push(...result.data);
      if (page >= (result.page_count ?? 1)) break;
    }
  } catch (error) {
    console.error(`Listing Permit users failed: ${describePermitError(error)}`);
    res.status(502).json({ message: 'listing users failed' });
    return;
  }
  res.status(200).json(toAppUsers(found));
}
