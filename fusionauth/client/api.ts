/** The calls the page makes to the app's server. The session cookie goes with each one. */

export interface User {
  id: string;
  email: string;
}

export type Action = 'view-personal-info' | 'view-gpg-key';

/** Permit's answer for one check, or why there is none. */
export type Decision =
  | { kind: 'permitted' }
  | { kind: 'denied'; message: string }
  | { kind: 'error'; message: string };

async function messageOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === 'string') return body.message;
  } catch {
    // The body is not JSON: the status says enough.
  }
  return `The server answered ${response.status}.`;
}

/** The signed-in user, or `null`. */
export async function fetchUser(): Promise<User | null> {
  const response = await fetch('/user', { credentials: 'same-origin' });
  if (!response.ok) throw new Error(await messageOf(response));
  const body = (await response.json()) as { user: User | null };
  return body.user;
}

/** Asks the server, which asks Permit, whether the signed-in user may do the action on the card. */
export async function checkPermission(action: Action): Promise<Decision> {
  const response = await fetch('/permit', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, resource: 'card' }),
  });
  if (!response.ok) return { kind: 'error', message: await messageOf(response) };
  const body = (await response.json()) as { permitted?: unknown; message?: unknown };
  if (body.permitted === true) return { kind: 'permitted' };
  if (body.permitted === false)
    return { kind: 'denied', message: typeof body.message === 'string' ? body.message : 'Denied.' };
  return { kind: 'error', message: 'The server sent no decision.' };
}

/** The card's GPG key; the server sends it only when Permit allows `view-gpg-key`. */
export async function fetchGpgKey(): Promise<string> {
  const response = await fetch('/gpg-key', { credentials: 'same-origin' });
  if (!response.ok) throw new Error(await messageOf(response));
  const body = (await response.json()) as { gpg: string };
  return body.gpg;
}
