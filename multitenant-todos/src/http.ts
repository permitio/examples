import type { Request } from 'express';
import { HttpError } from '#src/errors';
import type { User } from '#src/store';

declare global {
  namespace Express {
    interface Request {
      /** The signed-in user, set by the authentication middleware on every `/api/v1` request. */
      activeUser?: User;
    }
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_TITLE = 200;

export function activeUser(req: Request): User {
  if (req.activeUser === undefined) throw new HttpError(401, 'Sign in first');
  return req.activeUser;
}

/** A board or task ID from the path: a UUID, as the store makes them. */
export function idParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== 'string' || !UUID.test(value))
    throw new HttpError(404, `No such ${name.replace(/Id$/, '')}`);
  return value;
}

/** The request body's `title`: required, trimmed, at most 200 characters. */
export function titleOf(body: unknown): string {
  const title = (body as { title?: unknown } | undefined)?.title;
  if (typeof title !== 'string' || title.trim() === '')
    throw new HttpError(422, 'title is required');
  if (title.trim().length > MAX_TITLE)
    throw new HttpError(422, `title must be at most ${MAX_TITLE} characters`);
  return title.trim();
}

/** The 403 the app answers when Permit denies a check. */
export function denied(permission: string): HttpError {
  return new HttpError(403, `Forbidden: Permit denied ${permission} on this list`);
}
