import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const browserCookies = new Map([['persona', 'odalys']]);

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => ({ value: browserCookies.get(name) }) }),
  headers: async () => new Headers({ cookie: 'persona=odalys; other=1', authorization: 'x' }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const { ApiError, api } = await import('@/lib/api');

describe('api', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('API_URL', 'http://api:8000');
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('sends X-Demo-User and nothing else from the browser', async () => {
    fetchMock.mockResolvedValue(Response.json([]));
    await api('/api/products');
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('http://api:8000/api/products');
    expect(init?.headers).toEqual({ 'X-Demo-User': 'odalys', 'Content-Type': 'application/json' });
  });

  it('turns a 404 into the not-found page', async () => {
    fetchMock.mockResolvedValue(Response.json({ detail: 'Not found' }, { status: 404 }));
    await expect(api('/api/products/x')).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('raises the API detail on other errors', async () => {
    fetchMock.mockResolvedValue(Response.json({ detail: 'PDP unavailable' }, { status: 503 }));
    const call = api('/api/chat', { method: 'POST', body: { question: 'q' } });
    await expect(call).rejects.toBeInstanceOf(ApiError);
    await expect(call).rejects.toThrow('/api/chat: 503 PDP unavailable');
  });

  it('fails clearly without API_URL', async () => {
    vi.stubEnv('API_URL', '');
    await expect(api('/api/products')).rejects.toThrow('API_URL is not set');
  });
});
