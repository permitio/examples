import type { ApiResponse } from '#shared/types';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; message: string };

const isApiResponse = (body: unknown): body is ApiResponse<unknown> =>
  typeof body === 'object' && body !== null && 'success' in body;

/**
 * Calls the backend's API with the signed-in user's Firebase ID token as `Authorization: Bearer`.
 * The backend verifies the token and asks Permit about that user.
 */
export async function apiRequest<T>(
  idToken: string | undefined,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(idToken === undefined ? {} : { authorization: `Bearer ${idToken}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    return { ok: false, message: `Network error: ${error instanceof Error ? error.message : ''}` };
  }
  const json: unknown = await response.json().catch(() => undefined);
  if (!isApiResponse(json)) {
    return { ok: false, message: `The server answered ${response.status} without a JSON body.` };
  }
  return json.success ? { ok: true, data: json.data as T } : { ok: false, message: json.message };
}
