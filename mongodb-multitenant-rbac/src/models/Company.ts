import { model, Schema, type Types } from 'mongoose';

/** An organization. Each company is a tenant in Permit, keyed by its `_id`. */
export interface ICompany {
  name: string;
  /** The user who created the company. It is the company's first admin. */
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export const CompanySchema = new Schema<ICompany>(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

const Company = model<ICompany>('Company', CompanySchema);

export default Company;
