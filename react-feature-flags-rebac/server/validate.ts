import { isDemoUser } from '#shared/demo';
import { CATEGORY_ROLES, type CategoryRole } from '#shared/types';
import { badRequest } from '#server/errors';

const USER_KEY = /^[A-Za-z0-9_.@-]{1,64}$/;
const MAX_NAME = 80;
const MAX_CONTENT = 5_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A Permit user key: letters, digits and `_ . @ -`, up to 64 characters. */
export function parseUserKey(value: unknown, what = 'user'): string {
  if (typeof value !== 'string' || !USER_KEY.test(value)) {
    throw badRequest(`Missing or invalid ${what}: use 1-64 letters, digits, or _ . @ -`);
  }
  return value;
}

function parseName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length < 1 || name.length > MAX_NAME) {
    throw badRequest(`The document name needs 1 to ${MAX_NAME} characters.`);
  }
  return name;
}

function parseContent(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_CONTENT) {
    throw badRequest(`The content must be text of at most ${MAX_CONTENT} characters.`);
  }
  return value;
}

export function parseNewDocument(body: unknown): { name: string; content: string } {
  if (!isRecord(body)) throw badRequest('Send the document as a JSON object.');
  return { name: parseName(body['name']), content: parseContent(body['content']) };
}

/**
 * The fields an edit may change: the name and the content. The id and the category stay, so an edit
 * cannot move a document out of the category whose roles protect it.
 */
export function parseDocumentUpdate(body: unknown): { name?: string; content?: string } {
  if (!isRecord(body)) throw badRequest('Send the changes as a JSON object.');
  const update: { name?: string; content?: string } = {};
  if (body['name'] !== undefined) update.name = parseName(body['name']);
  if (body['content'] !== undefined) update.content = parseContent(body['content']);
  if (update.name === undefined && update.content === undefined) {
    throw badRequest('Send a new name or new content.');
  }
  return update;
}

/** The body of `POST /api/categories/:id/members`: one of the demo users and a category role. */
export function parseMember(body: unknown): { userId: string; role: CategoryRole } {
  if (!isRecord(body)) throw badRequest('Send the member as a JSON object.');
  const userId = parseUserKey(body['userId'], 'userId');
  if (!isDemoUser(userId)) throw badRequest(`${userId} is not one of the demo users.`);
  const role = CATEGORY_ROLES.find((r) => r.toLowerCase() === String(body['role']).toLowerCase());
  if (role === undefined) {
    throw badRequest(`The role must be one of ${CATEGORY_ROLES.join(', ')}.`);
  }
  return { userId, role };
}
