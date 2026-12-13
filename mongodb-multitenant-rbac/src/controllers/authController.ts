import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { inTransaction } from '#src/db';
import { HttpError } from '#src/lib/errors';
import { bodyOf, email, text } from '#src/lib/input';
import { generateToken } from '#src/middleware/auth';
import User, { type UserDocument } from '#src/models/User';
import { DEFAULT_TENANT } from '#src/policy';
import syncUserToPermit from '#src/utils/permit/syncUser';

const BCRYPT_ROUNDS = 12;
// Compared against when the email is unknown, so a login takes as long either way.
const NO_USER_HASH = bcrypt.hashSync('no-such-user', BCRYPT_ROUNDS);

const userJson = (user: UserDocument) => ({
  id: user.id,
  username: user.username,
  email: user.email,
});

/**
 * Signs a new user up: saves it in MongoDB and syncs it to Permit with the `viewer` role in the
 * `default` tenant, in one transaction, so a user Permit could not take is not saved either.
 */
export const registerUser = async (req: Request, res: Response) => {
  const body = bodyOf(req.body);
  const username = text(body, 'username', { min: 3, max: 50 });
  const address = email(body);
  const password = text(body, 'password', { min: 8, max: 72 });

  if (await User.exists({ $or: [{ email: address }, { username }] }))
    throw new HttpError(409, 'A user with this email or username exists already');

  const user = new User({
    username,
    email: address,
    password: await bcrypt.hash(password, BCRYPT_ROUNDS),
  });
  await inTransaction(async (session) => {
    await user.save({ session });
    await syncUserToPermit(user, DEFAULT_TENANT);
  });
  res.status(201).json({ user: userJson(user), token: await generateToken(user.id) });
};

/** Signs a user in with its email and password, and answers a session token. */
export const loginUser = async (req: Request, res: Response) => {
  const body = bodyOf(req.body);
  const address = email(body);
  const password = text(body, 'password', { max: 72 });

  const user = await User.findOne({ email: address }).select('+password');
  const matches = await bcrypt.compare(password, user?.password ?? NO_USER_HASH);
  if (user === null || !matches) throw new HttpError(401, 'Invalid email or password');
  res.json({ user: userJson(user), token: await generateToken(user.id) });
};
