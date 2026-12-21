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
  it('sends the user header and the JSON body to /api', async () => {
    answer(201, { success: true, data: { id: 1 } });

    const result = await apiRequest('customer1', 'POST', '/orders', { meals: [] });

    expect(result).toEqual({ ok: true, data: { id: 1 } });
    expect(fetchMock).toHaveBeenCalledWith('/api/orders', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        user: 'customer1',
      },
      body: '{"meals":[]}',
    });
  });

  it('sends no body with a GET', async () => {
    answer(200, { success: true, data: [] });

    await apiRequest('rider1', 'GET', '/orders');

    expect(fetchMock.mock.calls[0]?.[1]).not.toHaveProperty('body');
  });

  it("returns the server's message for a deny", async () => {
    answer(403, { success: false, message: 'You are not permitted to perform this action.' });

    expect(await apiRequest('rider1', 'POST', '/order/1/fulfill')).toEqual({
      ok: false,
      message: 'You are not permitted to perform this action.',
    });
  });

  it('reports an answer that is not the API envelope', async () => {
    answer(502, '<html>Bad Gateway</html>');

    expect(await apiRequest('rider1', 'GET', '/orders')).toEqual({
      ok: false,
      message: 'The server answered 502 without a JSON body.',
    });
  });

  it('reports a network failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    expect(await apiRequest('rider1', 'GET', '/orders')).toEqual({
      ok: false,
      message: 'Network error: Failed to fetch',
    });
  });
});
