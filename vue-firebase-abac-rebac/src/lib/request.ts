import type { ApiResponse } from '#shared/types';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

const isApiResponse = (body: unknown): body is ApiResponse<unknown> =>
  typeof body === 'object' && body !== null && 'success' in body;

/**
 * Calls the backend's API. The signed-in user's Firebase ID token goes in the Authorization header;
 * the backend verifies it and asks Permit about that user.
 */
export async function apiRequest<T>(
  idToken: string | undefined,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': 'application/json',
  };
  if (idToken !== undefined) headers['authorization'] = `Bearer ${idToken}`;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, status: 0, message: `Network error: ${detail}` };
  }
  const json: unknown = await response.json().catch(() => undefined);
  if (!isApiResponse(json)) {
    const message = `The server answered ${response.status} without a JSON body.`;
    return { ok: false, status: response.status, message };
  }
  if (json.success) return { ok: true, data: json.data as T };
  return { ok: false, status: response.status, message: json.message };
}
