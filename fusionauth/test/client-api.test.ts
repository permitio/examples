import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkPermission, fetchGpgKey, fetchUser } from '@/api';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(response: Response) {
  const fetch = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('the browser’s API client', () => {
  it('reads the signed-in user', async () => {
    stubFetch(Response.json({ user: { id: 'u', email: 'a@permit.io' } }));
    await expect(fetchUser()).resolves.toEqual({ id: 'u', email: 'a@permit.io' });
  });

  it('sends the action and the card, never a user', async () => {
    const fetch = stubFetch(Response.json({ permitted: true }));
    await expect(checkPermission('view-gpg-key')).resolves.toEqual({ kind: 'permitted' });
    const [, init] = (fetch.mock.calls[0] ?? []) as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ action: 'view-gpg-key', resource: 'card' });
  });

  it('tells a deny from an error', async () => {
    stubFetch(Response.json({ permitted: false, message: 'NOT PERMITTED' }));
    await expect(checkPermission('view-gpg-key')).resolves.toEqual({
      kind: 'denied',
      message: 'NOT PERMITTED',
    });
    stubFetch(new Response('Bad gateway', { status: 502 }));
    await expect(checkPermission('view-gpg-key')).resolves.toEqual({
      kind: 'error',
      message: 'The server answered 502.',
    });
  });

  it('treats an answer without a decision as an error', async () => {
    stubFetch(Response.json({ message: 'odd' }));
    await expect(checkPermission('view-gpg-key')).resolves.toEqual({
      kind: 'error',
      message: 'The server sent no decision.',
    });
    stubFetch(Response.json({ message: 'Sign in first.' }, { status: 401 }));
    await expect(checkPermission('view-gpg-key')).resolves.toEqual({
      kind: 'error',
      message: 'Sign in first.',
    });
  });

  it('throws the server’s message when the key is refused', async () => {
    stubFetch(Response.json({ message: 'Sign in first.' }, { status: 401 }));
    await expect(fetchGpgKey()).rejects.toThrow('Sign in first.');
  });
});
