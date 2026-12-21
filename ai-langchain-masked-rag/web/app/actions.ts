'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';

import { ApiError, api } from '@/lib/api';
import { APPEARANCE_COOKIE, PERSONA_COOKIE, appearanceFrom, personaFrom } from '@/lib/identity';
import type { Answer, Share, ShareLevel } from '@/lib/types';

const YEAR = 60 * 60 * 24 * 365;

export async function setPersona(key: string): Promise<void> {
  const store = await cookies();
  store.set(PERSONA_COOKIE, personaFrom(key), { path: '/', sameSite: 'lax', maxAge: YEAR });
  revalidatePath('/', 'layout');
}

export async function setAppearance(value: string): Promise<void> {
  const store = await cookies();
  store.set(APPEARANCE_COOKIE, appearanceFrom(value), { path: '/', sameSite: 'lax', maxAge: YEAR });
  revalidatePath('/', 'layout');
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

async function attempt<T>(call: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function shareDocument(
  document: string,
  user: string,
  level: ShareLevel,
): Promise<Result<Share[]>> {
  const result = await attempt(() =>
    api<Share[]>(
      `/api/documents/${encodeURIComponent(document)}/shares/${encodeURIComponent(user)}`,
      {
        method: 'PUT',
        body: { level },
      },
    ),
  );
  revalidatePath(`/documents/${document}`);
  return result;
}

export async function unshareDocument(document: string, user: string): Promise<Result<Share[]>> {
  const result = await attempt(() =>
    api<Share[]>(
      `/api/documents/${encodeURIComponent(document)}/shares/${encodeURIComponent(user)}`,
      {
        method: 'DELETE',
      },
    ),
  );
  revalidatePath(`/documents/${document}`);
  return result;
}

export async function ask(question: string): Promise<Result<Answer>> {
  return attempt(() => api<Answer>('/api/chat', { method: 'POST', body: { question } }));
}
