import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';

import { PERSONA_COOKIE, personaFrom, type PersonaKey } from '@/lib/identity';

/** An answer from the API that the page cannot show as data. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function apiUrl(): string {
  const url = process.env['API_URL'];
  if (!url) throw new Error('API_URL is not set: point it at the API, e.g. http://api:8000');
  return url;
}

/**
 * The headers of every API request: the persona and the body type. Nothing from the browser's own
 * request is passed on.
 */
export function apiHeaders(persona: PersonaKey): Record<string, string> {
  return { 'X-Demo-User': persona, 'Content-Type': 'application/json' };
}

export async function currentPersona(): Promise<PersonaKey> {
  return personaFrom((await cookies()).get(PERSONA_COOKIE)?.value);
}

async function detailOf(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const body = JSON.parse(text) as { detail?: unknown };
    return typeof body.detail === 'string' ? body.detail : text;
  } catch {
    return text;
  }
}

/**
 * Calls the API as the current persona. A 404 renders the not-found page, the same for a record the
 * persona cannot see and one that does not exist.
 */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}) {
  const persona = await currentPersona();
  const response = await fetch(`${apiUrl()}${path}`, {
    method: init.method ?? 'GET',
    headers: apiHeaders(persona),
    cache: 'no-store',
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (response.status === 404) notFound();
  if (!response.ok) {
    throw new ApiError(response.status, `${path}: ${response.status} ${await detailOf(response)}`);
  }
  return (await response.json()) as T;
}
