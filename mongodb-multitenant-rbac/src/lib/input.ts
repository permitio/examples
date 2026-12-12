import { isValidObjectId } from 'mongoose';
import { HttpError } from '#src/lib/errors';

/** A request body as JSON gives it: anything may be missing or of the wrong type. */
export type Body = Record<string, unknown>;

export function bodyOf(raw: unknown): Body {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Body) : {};
}

/**
 * A required string field, trimmed, of `min` to `max` characters. Only strings pass, so a JSON
 * object such as `{ "$ne": null }` never reaches a MongoDB query.
 */
export function text(body: Body, name: string, { min = 1, max = 200 } = {}): string {
  const value = body[name];
  if (typeof value !== 'string') throw new HttpError(400, `${name} is required`);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max)
    throw new HttpError(400, `${name} must be ${min} to ${max} characters`);
  return trimmed;
}

/** A field holding a MongoDB ObjectId, as a string. */
export function objectId(value: unknown, name: string): string {
  if (typeof value !== 'string' || !isValidObjectId(value) || !/^[0-9a-f]{24}$/i.test(value))
    throw new HttpError(400, `${name} must be an ObjectId (24 hex characters)`);
  return value;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function email(body: Body, name = 'email'): string {
  const value = text(body, name, { min: 3, max: 254 }).toLowerCase();
  if (!EMAIL.test(value)) throw new HttpError(400, `${name} must be an email address`);
  return value;
}
