import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { jwtSecret } from '#src/lib/config';
import { getUser } from '#src/lib/db';
import { json, parseBody, text, withErrors } from '#src/lib/http';

/** Compared against when the email is unknown, so both failures take as long. */
const NO_USER_HASH = await bcrypt.hash('no such user', 10);

/**
 * POST /auth/login: checks the password and returns a JWT, signed with JWT_SECRET, that carries the
 * user's email (`sub`), department and classification for an hour.
 */
export const handler = withErrors('log in', async (event) => {
  const body = parseBody(event);
  const email = text(body?.['email'], 254)?.toLowerCase();
  const password = body?.['password'];
  if (email === undefined || typeof password !== 'string') {
    return json(400, { message: 'Send an email and a password' });
  }

  const user = await getUser(email);
  const matches = await bcrypt.compare(password, user?.password ?? NO_USER_HASH);
  if (user === undefined || !matches) return json(401, { message: 'Invalid credentials' });

  const token = jwt.sign(
    { department: user.department, classification: user.classification },
    jwtSecret(),
    { subject: user.email, algorithm: 'HS256', expiresIn: '1h' },
  );
  return json(200, { token, department: user.department });
});
