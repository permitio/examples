import { type HydratedDocument, model, Schema } from 'mongoose';

/** A person who signs in. Synced to Permit as a user, keyed by its `_id`. */
export interface IUser {
  username: string;
  email: string;
  /** A bcrypt hash. Never selected unless a query asks for it (`select('+password')`). */
  password: string;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<IUser>;

const UserSchema = new Schema<IUser>(
  {
    username: { type: String, required: true, unique: true, trim: true, minlength: 3 },
    email: { type: String, required: true, unique: true, trim: true, lowercase: true },
    password: { type: String, required: true, select: false },
  },
  { timestamps: true },
);

const User = model<IUser>('User', UserSchema);

export default User;
