import { describe, expect, it, vi } from 'vitest';
import { askPermission } from '@/lib/ask-permission';

function fetcherAnswering(status: number, body: string) {
  return vi.fn(async (_url: string | URL | Request) => new Response(body, { status }));
}

describe('askPermission', () => {
  it.each(['permitted', 'not-permitted'] as const)('returns %s', async (decision) => {
    const fetcher = fetcherAnswering(200, JSON.stringify({ status: decision }));
    await expect(askPermission('delete', fetcher)).resolves.toBe(decision);
    expect(fetcher).toHaveBeenCalledWith('/api/getPermissions.json?operation=delete');
  });

  it("throws the API's problem when there is no decision", async () => {
    const fetcher = fetcherAnswering(502, JSON.stringify({ problem: 'the PDP gave no answer' }));
    await expect(askPermission('update', fetcher)).rejects.toThrow('the PDP gave no answer');
  });

  it('throws on an answer that is not JSON', async () => {
    const fetcher = fetcherAnswering(500, '<html>Internal error</html>');
    await expect(askPermission('update', fetcher)).rejects.toThrow('HTTP 500');
  });

  it('throws on a JSON answer without a known status', async () => {
    const fetcher = fetcherAnswering(200, JSON.stringify({ status: 'maybe' }));
    await expect(askPermission('read', fetcher)).rejects.toThrow('unexpected answer');
  });
});
