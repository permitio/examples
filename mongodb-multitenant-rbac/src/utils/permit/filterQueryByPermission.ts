import { isValidObjectId, type QueryFilter } from 'mongoose';
import { PermitError } from '#src/lib/errors';
import permit from '#src/lib/permit';
import Membership from '#src/models/Membership';
import type { ITicket } from '#src/models/Ticket';
import { TICKET } from '#src/policy';

const READ = `${TICKET}:read`;

/** A filter that matches no ticket. */
const NOTHING: QueryFilter<ITicket> = { _id: { $in: [] } };

/**
 * PDP-level filtering based on the information graph: one call asks the PDP for everything the user
 * may do in its companies (`getUserPermissions`), and the answer becomes a MongoDB filter, so the
 * database returns only the tickets the user may read.
 *
 * - A company where the user's role grants `Ticket:read` (admin, agent) adds all its tickets.
 * - A ticket where the user holds `Ticket#viewer` (its creator) adds that ticket.
 *
 * The two are combined with `$or`, and a user with neither gets a filter that matches nothing.
 */
const filterQueryByPermission = async (userId: string): Promise<QueryFilter<ITicket>> => {
  const memberships = await Membership.find({ user: userId }).select('company');
  const companyIds = memberships.map((membership) => membership.company.toString());
  if (companyIds.length === 0) return NOTHING;

  let permissions: Awaited<ReturnType<typeof permit.getUserPermissions>>;
  try {
    // Permit check: everything the user may do in its companies' tenants and their tickets.
    permissions = await permit.getUserPermissions(userId, companyIds, undefined, [
      TICKET,
      '__tenant',
    ]);
  } catch (err) {
    throw new PermitError("Permit's PDP did not answer", err);
  }

  const allowedTenants: string[] = [];
  const allowedTickets: string[] = [];
  for (const [key, { permissions: granted }] of Object.entries(permissions)) {
    if (!granted.includes(READ)) continue;
    const [type, id = ''] = key.split(':');
    if (type === '__tenant' && companyIds.includes(id)) allowedTenants.push(id);
    else if (type === TICKET && isValidObjectId(id)) allowedTickets.push(id);
  }

  const any: QueryFilter<ITicket>[] = [];
  if (allowedTenants.length > 0) any.push({ company: { $in: allowedTenants } });
  if (allowedTickets.length > 0) any.push({ _id: { $in: allowedTickets } });
  return any.length === 0 ? NOTHING : { $or: any };
};

export default filterQueryByPermission;
