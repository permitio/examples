import { describe, expect, it, vi } from 'vitest';
import { fetchUserJwt, iframeSnippet, loginError, loginSnippet } from '@/lib/elements-login';

const answer = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));

describe('fetchUserJwt', () => {
  it('posts the user to the JWT route and returns the token', async () => {
    const fetchImpl = answer({ token: 'a.b.c' });
    await expect(fetchUserJwt('alice@example.com', fetchImpl)).resolves.toBe('a.b.c');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/auth/jwt');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ user: 'alice@example.com' });
  });

  it("fails with the route's error", async () => {
    await expect(fetchUserJwt('x', answer({ error: 'x is not a demo user' }, 400))).rejects.toThrow(
      'Could not get a JWT for x: x is not a demo user',
    );
  });

  it('fails with the status when the answer is not JSON', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('oops', { status: 502 }));
    await expect(fetchUserJwt('x', fetchImpl)).rejects.toThrow('HTTP 502');
  });
});

describe('loginSnippet', () => {
  it("leaves permitApiUrl out for Permit's cloud", () => {
    const snippet = loginSnippet({
      tenant: 'default',
      envId: 'env1',
      permitApiUrl: 'https://api.permit.io',
    });
    expect(snippet).toContain("tenant: 'default'");
    expect(snippet).toContain("envId: 'env1'");
    expect(snippet).not.toContain('permitApiUrl');
  });

  it('passes permitApiUrl for any other deployment', () => {
    expect(
      loginSnippet({ tenant: 't', envId: 'e', permitApiUrl: 'http://localhost:8000' }),
    ).toContain("permitApiUrl: 'http://localhost:8000'");
  });
});

describe('iframeSnippet', () => {
  it('embeds the URL with a title', () => {
    expect(iframeSnippet('https://embed.test/x?envId=e', 'Audit Logs')).toContain(
      'src="https://embed.test/x?envId=e"\n  title="Audit Logs"',
    );
  });
});

describe('loginError', () => {
  it('reads the string permit-js rejects with, or an error message', () => {
    expect(loginError('USER_NOT_FOUND')).toBe('USER_NOT_FOUND');
    expect(loginError(new Error('timed out'))).toBe('timed out');
    expect(loginError(42)).toBe('Permit Elements login failed');
  });
});
