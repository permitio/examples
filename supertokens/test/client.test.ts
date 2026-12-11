import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkPermission, fetchGpgKey } from '#lib/client';

const fetchMock = vi.fn<typeof fetch>();
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('checkPermission', () => {
  it('posts the action on the card to /api/auth/permit', async () => {
    fetchMock.mockResolvedValue(json(200, { permitted: true }));

    await expect(checkPermission('view-gpg-key')).resolves.toEqual({ kind: 'allowed' });
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/permit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'view-gpg-key', resource: 'card' }),
    });
  });

  it('reports a 403 as denied, with the message', async () => {
    fetchMock.mockResolvedValue(json(403, { message: 'NOT PERMITTED' }));

    await expect(checkPermission('view-gpg-key')).resolves.toEqual({
      kind: 'denied',
      message: 'NOT PERMITTED',
    });
  });

  it('reports any other failure as an error, even without a JSON body', async () => {
    fetchMock.mockResolvedValue(
      new Response('gateway', { status: 502, statusText: 'Bad Gateway' }),
    );

    await expect(checkPermission('view-personal-info')).resolves.toEqual({
      kind: 'error',
      message: 'HTTP 502 Bad Gateway',
    });
  });

  it('reports a network failure as an error instead of throwing', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(checkPermission('view-personal-info')).resolves.toEqual({
      kind: 'error',
      message: 'Could not reach the app: Failed to fetch',
    });
  });
});

describe('fetchGpgKey', () => {
  it('returns the key', async () => {
    fetchMock.mockResolvedValue(json(200, { gpg: 'KEY' }));

    await expect(fetchGpgKey()).resolves.toEqual({ key: 'KEY' });
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/gpg-key', undefined);
  });

  it('returns the error message when the route refuses', async () => {
    fetchMock.mockResolvedValue(json(403, { message: 'NOT PERMITTED' }));

    await expect(fetchGpgKey()).resolves.toEqual({ error: 'NOT PERMITTED' });
  });

  it('returns an error when the answer has no key', async () => {
    fetchMock.mockResolvedValue(json(200, {}));

    await expect(fetchGpgKey()).resolves.toEqual({ error: 'The answer had no key.' });
  });

  it('returns an error instead of throwing when the network fails', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(fetchGpgKey()).resolves.toEqual({
      error: 'Could not reach the app: Failed to fetch',
    });
  });
});
