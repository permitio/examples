import type { Request, Response } from 'express';
import { inTransaction } from '#src/db';
import { HttpError, PermitError } from '#src/lib/errors';
import { type Body, bodyOf, objectId, text } from '#src/lib/input';
import permit from '#src/lib/permit';
import { signedInUser } from '#src/middleware/auth';
import Company from '#src/models/Company';
import Membership from '#src/models/Membership';
import Ticket, {
  TICKET_STATUSES,
  type TicketDocument,
  type TicketStatus,
} from '#src/models/Ticket';
import User from '#src/models/User';
import { TICKET, TICKET_VIEWER } from '#src/policy';
import assignRole from '#src/utils/permit/assignRole';
import checkUserPermission from '#src/utils/permit/checkUserPermission';
import createResourceInstance from '#src/utils/permit/createResourceInstance';
import filterQueryByPermission from '#src/utils/permit/filterQueryByPermission';
import filterTicketsByPermission from '#src/utils/permit/filterTicketsByPermission';

/** The two ways GET /api/tickets can filter, as in the blog post. */
export const TICKET_FILTERS = ['query', 'bulk-check'] as const;
export type TicketFilter = (typeof TICKET_FILTERS)[number];

const DENIED = 'Permission denied';

/** The tickets as the API answers them, with their creators' usernames and companies' names. */
async function ticketsJson(tickets: TicketDocument[]) {
  const [users, companies] = await Promise.all([
    User.find({ _id: { $in: tickets.map((t) => t.createdBy) } }).select('username'),
    Company.find({ _id: { $in: tickets.map((t) => t.company) } }).select('name'),
  ]);
  const usernames = new Map(users.map((u) => [u.id, u.username]));
  const names = new Map(companies.map((c) => [c.id, c.name]));
  return tickets.map((t) => ({
    id: t.id,
    subject: t.subject,
    description: t.description,
    status: t.status,
    company: { id: t.company.toString(), name: names.get(t.company.toString()) ?? null },
    createdBy: {
      id: t.createdBy.toString(),
      username: usernames.get(t.createdBy.toString()) ?? null,
    },
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  }));
}

/** The ticket named in the path, or a 404. */
async function findTicket(req: Request): Promise<TicketDocument> {
  const id = req.params['ticketId'];
  const ticket =
    typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id) ? await Ticket.findById(id) : null;
  if (ticket === null) throw new HttpError(404, 'Ticket not found');
  return ticket;
}

/** Asks the PDP whether the signed-in user may take the action on this one ticket. */
const mayOnTicket = (userId: string, action: string, ticket: TicketDocument) =>
  checkUserPermission({
    user: userId,
    action,
    resource: { type: TICKET, key: ticket.id, tenant: ticket.company.toString() },
  });

/**
 * Creates a ticket in a company, when Permit lets the user create tickets in that company's tenant.
 * The ticket becomes a resource instance in Permit, and its creator gets `Ticket#viewer` on it, so
 * a customer can read the tickets it created.
 */
export const createTicket = async (req: Request, res: Response) => {
  const user = signedInUser(req);
  const body = bodyOf(req.body);
  const subject = text(body, 'subject', { max: 200 });
  const description = text(body, 'description', { max: 5000 });
  const companyId = objectId(body['companyId'], 'companyId');

  const permitted = await checkUserPermission({
    user: user.id,
    action: 'create',
    resource: { type: TICKET, tenant: companyId },
  });
  if (!permitted) throw new HttpError(403, `${DENIED}: you may not create tickets in this company`);

  const ticket = new Ticket({ subject, description, createdBy: user._id, company: companyId });
  await inTransaction(async (session) => {
    await ticket.save({ session });
    await createResourceInstance({ key: ticket.id, resource: TICKET, tenant: companyId });
    await assignRole({
      user,
      role: TICKET_VIEWER.key,
      resource_instance: `${TICKET}:${ticket.id}`,
      tenantId: companyId,
    });
  });

  const [json] = await ticketsJson([ticket]);
  res.status(201).json({ message: 'Ticket created successfully', ticket: json });
};

/**
 * The tickets the signed-in user may read, filtered by Permit in one of two ways (`?filter=`):
 *
 * - `query` (the default): `filterQueryByPermission` turns the PDP's answer into a MongoDB filter, so
 *   the database returns only the allowed tickets.
 * - `bulk-check`: the tickets of the user's companies are read first, then
 *   `filterTicketsByPermission` keeps those the PDP allows, in one bulk check.
 */
export const getTicketsForUser = async (req: Request, res: Response) => {
  const user = signedInUser(req);
  const filter = req.query['filter'] ?? 'query';
  if (filter !== 'query' && filter !== 'bulk-check')
    throw new HttpError(400, `filter must be one of: ${TICKET_FILTERS.join(', ')}`);

  let tickets: TicketDocument[];
  if (filter === 'query') {
    tickets = await Ticket.find(await filterQueryByPermission(user.id)).sort({ createdAt: 1 });
  } else {
    const memberships = await Membership.find({ user: user._id }).select('company');
    const candidates = await Ticket.find({
      company: { $in: memberships.map((m) => m.company) },
    }).sort({ createdAt: 1 });
    tickets = await filterTicketsByPermission(user.id, candidates);
  }
  res.json(await ticketsJson(tickets));
};

/** The fields a PUT may change. Anything else (the company, the creator) stays as it is. */
function ticketUpdate(
  body: Body,
): Partial<{ subject: string; description: string; status: TicketStatus }> {
  const update: Partial<{ subject: string; description: string; status: TicketStatus }> = {};
  if (body['subject'] !== undefined) update.subject = text(body, 'subject', { max: 200 });
  if (body['description'] !== undefined)
    update.description = text(body, 'description', { max: 5000 });
  if (body['status'] !== undefined) {
    const status = body['status'];
    if (!(TICKET_STATUSES as readonly unknown[]).includes(status))
      throw new HttpError(400, `status must be one of: ${TICKET_STATUSES.join(', ')}`);
    update.status = status as TicketStatus;
  }
  if (Object.keys(update).length === 0)
    throw new HttpError(400, 'Send at least one of subject, description and status');
  return update;
}

/** Updates a ticket's subject, description or status, when Permit allows `update` on it. */
export const updateTicket = async (req: Request, res: Response) => {
  const user = signedInUser(req);
  const update = ticketUpdate(bodyOf(req.body));
  const ticket = await findTicket(req);
  if (!(await mayOnTicket(user.id, 'update', ticket)))
    throw new HttpError(403, `${DENIED}: you may not update this ticket`);

  ticket.set(update);
  await ticket.save();
  const [json] = await ticketsJson([ticket]);
  res.json({ message: 'Ticket updated successfully', ticket: json });
};

/** Deletes a ticket, and its resource instance in Permit, when Permit allows `delete` on it. */
export const deleteTicket = async (req: Request, res: Response) => {
  const user = signedInUser(req);
  const ticket = await findTicket(req);
  if (!(await mayOnTicket(user.id, 'delete', ticket)))
    throw new HttpError(403, `${DENIED}: you may not delete this ticket`);

  await inTransaction(async (session) => {
    await ticket.deleteOne({ session });
    try {
      // Permit write: delete the ticket's resource instance (api.resourceInstances.delete).
      await permit.api.resourceInstances.delete(`${TICKET}:${ticket.id}`);
    } catch (err) {
      throw new PermitError(`Could not delete ${TICKET}:${ticket.id} in Permit`, err);
    }
  });
  res.json({ message: 'Ticket deleted successfully', ticketId: ticket.id });
};
