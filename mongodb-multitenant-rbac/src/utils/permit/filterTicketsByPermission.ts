import { PermitError } from '#src/lib/errors';
import permit from '#src/lib/permit';
import type { TicketDocument } from '#src/models/Ticket';
import { TICKET } from '#src/policy';

/**
 * PDP-level filtering with `bulkCheck`: one call asks the PDP whether the user may read each of the
 * tickets, and only the allowed ones are kept.
 */
async function filterTicketsByPermission(
  userId: string,
  tickets: TicketDocument[],
): Promise<TicketDocument[]> {
  if (tickets.length === 0) return [];
  let allowed: boolean[];
  try {
    // Permit check: one bulk call, a `read` check per ticket, each in its company's tenant.
    allowed = await permit.bulkCheck(
      tickets.map((ticket) => ({
        user: userId,
        action: 'read',
        resource: { type: TICKET, key: ticket.id, tenant: ticket.company.toString() },
      })),
    );
  } catch (err) {
    throw new PermitError("Permit's PDP did not answer", err);
  }
  if (allowed.length !== tickets.length)
    throw new PermitError("Permit's PDP did not answer", `got ${allowed.length} answers`);
  return tickets.filter((_, index) => allowed[index] === true);
}

export default filterTicketsByPermission;
