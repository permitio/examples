import type { ApiError, CategoryRole, CategorySummary, Document } from '#shared/types';

/** An API answer that was not 2xx: the status and the server's message. */
export class RequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RequestError';
    this.status = status;
  }
}

/** Calls the API as `userId` (the `user-id` header) and returns the JSON answer. */
async function request<T>(userId: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { 'user-id': userId, 'Content-Type': 'application/json' },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message = (body as Partial<ApiError> | undefined)?.error;
    throw new RequestError(response.status, message ?? `${init.method ?? 'GET'} ${path} failed`);
  }
  return body as T;
}

export const fetchCategories = (userId: string) =>
  request<CategorySummary[]>(userId, '/categories');

export const fetchCategoryDocuments = (categoryId: string, userId: string) =>
  request<Document[]>(userId, `/categories/${encodeURIComponent(categoryId)}/documents`);

export const createDocument = (
  categoryId: string,
  fields: { name: string; content: string },
  userId: string,
) =>
  request<Document>(userId, `/categories/${encodeURIComponent(categoryId)}/documents`, {
    method: 'POST',
    body: JSON.stringify(fields),
  });

export const fetchDocument = (documentId: string, userId: string) =>
  request<Document>(userId, `/documents/${encodeURIComponent(documentId)}`);

export const updateDocument = (
  documentId: string,
  changes: { name: string; content: string },
  userId: string,
) =>
  request<Document>(userId, `/documents/${encodeURIComponent(documentId)}`, {
    method: 'PUT',
    body: JSON.stringify(changes),
  });

export const assignCategoryMember = (
  categoryId: string,
  member: { userId: string; role: CategoryRole },
  adminId: string,
) =>
  request<{ message: string }>(adminId, `/categories/${encodeURIComponent(categoryId)}/members`, {
    method: 'POST',
    body: JSON.stringify(member),
  });
