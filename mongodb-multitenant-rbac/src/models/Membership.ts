import { model, Schema, type Types } from 'mongoose';

/**
 * A user's membership of a company: the many-to-many link between users and companies. The app uses
 * it to list a user's companies; the user's role in each company lives in Permit.
 */
export interface IMembership {
  user: Types.ObjectId;
  company: Types.ObjectId;
  /** Who added the user: the user itself for a company it created, or the company's admin. */
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export const MembershipSchema = new Schema<IMembership>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    company: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

// One membership per user and company.
MembershipSchema.index({ user: 1, company: 1 }, { unique: true });

const Membership = model<IMembership>('Membership', MembershipSchema);

export default Membership;
