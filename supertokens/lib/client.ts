import { CARD, type Action } from '#lib/policy';

/** What the browser learns from one of the app's API routes. */
export type Answer =
  | { kind: 'allowed' }
  | { kind: 'denied'; message: string }
  | { kind: 'error'; message: string };

async function messageOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === 'string') return body.message;
  } catch {
    // Not JSON: fall back to the status line below.
  }
  return `HTTP ${response.status} ${response.statusText}`.trimEnd();
}

/** `fetch`, with a network failure (app down, browser offline) turned into a message. */
async function request(url: string, init?: RequestInit): Promise<Response | string> {
  try {
    return await fetch(url, init);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return `Could not reach the app: ${reason}`;
  }
}

/** Asks `/api/auth/permit` whether the signed-in user may do `action` on the card. */
export async function checkPermission(action: Action): Promise<Answer> {
  const response = await request('/api/auth/permit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, resource: CARD }),
  });
  if (typeof response === 'string') return { kind: 'error', message: response };
  if (response.ok) return { kind: 'allowed' };
  const message = await messageOf(response);
  return response.status === 403 ? { kind: 'denied', message } : { kind: 'error', message };
}

/** Reads the card's GPG key from `/api/auth/gpg-key`. */
export async function fetchGpgKey(): Promise<{ key: string } | { error: string }> {
  const response = await request('/api/auth/gpg-key');
  if (typeof response === 'string') return { error: response };
  if (!response.ok) return { error: await messageOf(response) };
  const body = (await response.json()) as { gpg?: unknown };
  return typeof body.gpg === 'string' ? { key: body.gpg } : { error: 'The answer had no key.' };
}
