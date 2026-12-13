import { type HydratedDocument, model, Schema, type Types } from 'mongoose';

export const TICKET_STATUSES = ['open', 'in-progress', 'resolved'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/**
 * A support ticket. Each ticket is an instance of the `Ticket` resource in Permit, keyed by its
 * `_id`, in the tenant of its company.
 */
export interface ITicket {
  subject: string;
  description: string;
  status: TicketStatus;
  /** The user who created the ticket. It gets the `Ticket#viewer` role on it. */
  createdBy: Types.ObjectId;
  /** The user handling the ticket, if any. */
  assignedTo?: Types.ObjectId;
  /** The company (tenant) the ticket belongs to. */
  company: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export type TicketDocument = HydratedDocument<ITicket>;

const TicketSchema = new Schema<ITicket>(
  {
    subject: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, required: true, trim: true, maxlength: 5000 },
    status: { type: String, enum: TICKET_STATUSES, default: 'open' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User' },
    company: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
  },
  { timestamps: true },
);

const Ticket = model<ITicket>('Ticket', TicketSchema);

export default Ticket;
