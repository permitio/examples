import bcrypt from 'bcryptjs';
import { syncUserWithPermit } from '#src/helper_functions/assign_resource_instance_to_users';
import { createUser, deleteUser } from '#src/lib/db';
import { json, parseBody, text, withErrors } from '#src/lib/http';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 8;

/**
 * POST /auth/register: stores the user, then syncs them to Permit with their `department` and
 * `classification` attributes, which the ABAC rules read. The demo lets users pick both; a real app
 * would take them from its directory.
 */
export const handler = withErrors('register the user', async (event) => {
  const body = parseBody(event);
  const email = text(body?.['email'], 254)?.toLowerCase();
  const password = body?.['password'];
  const department = text(body?.['department'], 64);
  const classification = text(body?.['classification'] ?? 'regular', 64);
  if (email === undefined || !EMAIL.test(email)) {
    return json(400, { message: 'Send a valid email' });
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return json(400, { message: `Send a password of at least ${MIN_PASSWORD_LENGTH} characters` });
  }
  if (department === undefined || classification === undefined) {
    return json(400, { message: 'Send a department, and a classification if you want one' });
  }

  const created = await createUser({
    email,
    password: await bcrypt.hash(password, 10),
    department,
    classification,
    createdAt: new Date().toISOString(),
  });
  if (!created) return json(409, { message: 'That email is already registered' });

  try {
    await syncUserWithPermit({ key: email, email, attributes: { department, classification } });
  } catch (error) {
    // Without its attributes in Permit the user could do nothing, so undo the registration.
    await deleteUser(email);
    throw error;
  }
  return json(201, { message: 'User registered successfully' });
});
