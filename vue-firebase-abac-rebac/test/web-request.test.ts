import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@/lib/request';

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal('fetch', fetchMock);

const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValueOnce(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  );

afterEach(() => fetchMock.mockReset());

describe('apiRequest', () => {
  it('sends the ID token as a Bearer token and the JSON body to /api', async () => {
    answer(201, { success: true, data: { id: 'abcd1234' } });

    const result = await apiRequest('id-token', 'POST', '/orders', { meals: [] });

    expect(result).toEqual({ ok: true, data: { id: 'abcd1234' } });
    expect(fetchMock).toHaveBeenCalledWith('/api/orders', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: 'Bearer id-token',
      },
      body: '{"meals":[]}',
    });
  });

  it('sends no Authorization header without a token, and no body with a GET', async () => {
    answer(401, { success: false, message: 'You are not signed in.' });

    const result = await apiRequest(undefined, 'GET', '/orders');

    expect(result).toEqual({ ok: false, status: 401, message: 'You are not signed in.' });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init).not.toHaveProperty('body');
    expect(init?.headers).not.toHaveProperty('authorization');
  });

  it("returns the server's status and message for a deny", async () => {
    answer(403, { success: false, message: 'You are not permitted to create Order.' });

    expect(await apiRequest('id-token', 'POST', '/orders')).toEqual({
      ok: false,
      status: 403,
      message: 'You are not permitted to create Order.',
    });
  });

  it('reports an answer that is not the API envelope', async () => {
    answer(502, '<html>Bad Gateway</html>');

    expect(await apiRequest('id-token', 'GET', '/orders')).toEqual({
      ok: false,
      status: 502,
      message: 'The server answered 502 without a JSON body.',
    });
  });

  it('reports a network failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    expect(await apiRequest('id-token', 'GET', '/orders')).toEqual({
      ok: false,
      status: 0,
      message: 'Network error: Failed to fetch',
    });
  });
});
