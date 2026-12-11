import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  authorizeUrl,
  FusionAuthError,
  listUsers,
  logoutUrl,
  signInUser,
  waitForKickstart,
} from '#src/fusionauth';
import { FUSIONAUTH } from '#test/fake-fusionauth';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const grant = { code: 'c', verifier: 'v', redirectUri: 'http://localhost:3000/oauth-callback' };

describe('authorizeUrl and logoutUrl', () => {
  it('use FusionAuth’s address as the browser sees it', () => {
    const authorize = authorizeUrl(FUSIONAUTH, { redirectUri: 'r', challenge: 'c', state: 's' });
    expect(authorize).toMatch(/^http:\/\/localhost:9011\/oauth2\/authorize\?/);
    expect(logoutUrl(FUSIONAUTH, 'http://localhost:3000/')).toBe(
      `http://localhost:9011/oauth2/logout?client_id=${FUSIONAUTH.clientId}` +
        '&post_logout_redirect_uri=http%3A%2F%2Flocalhost%3A3000%2F',
    );
  });
});

describe('signInUser', () => {
  it('fails when FusionAuth cannot be reached', async () => {
    stubFetch(() => {
      throw new TypeError('fetch failed');
    });
    await expect(signInUser(FUSIONAUTH, grant)).rejects.toThrow(
      'token exchange: FusionAuth did not answer at http://fusionauth:9011/oauth2/token (fetch failed)',
    );
  });

  it('fails when the token answer has no access token', async () => {
    stubFetch(() => Response.json({ token_type: 'Bearer' }));
    await expect(signInUser(FUSIONAUTH, grant)).rejects.toThrow(
      "token exchange: FusionAuth's answer has no access_token",
    );
  });

  it('fails when the answer is not JSON', async () => {
    stubFetch(() => new Response('<html>'));
    await expect(signInUser(FUSIONAUTH, grant)).rejects.toBeInstanceOf(FusionAuthError);
  });

  it('fails when the user info has no email', async () => {
    stubFetch((url) =>
      url.endsWith('/token') ? Response.json({ access_token: 't' }) : Response.json({ sub: 'u' }),
    );
    await expect(signInUser(FUSIONAUTH, grant)).rejects.toThrow(
      "user info: FusionAuth's answer has no email",
    );
  });
});

describe('listUsers', () => {
  it('reads every page and skips users without an email', async () => {
    const all = Array.from({ length: 150 }, (_, i) => ({
      id: `u${i}`,
      email: `u${i}@example.com`,
    }));
    all[3] = { id: 'u3', email: undefined as unknown as string };
    const fetch = stubFetch((_url, init) => {
      const { search } = JSON.parse(String(init?.body)) as { search: { startRow: number } };
      const page = all.slice(search.startRow, search.startRow + 100);
      return Response.json({ users: page, total: all.length });
    });
    const users = await listUsers('http://fusionauth:9011', 'api-key');
    expect(users).toHaveLength(149);
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('http://fusionauth:9011/api/user/search');
    expect(new Headers(init?.headers).get('authorization')).toBe('api-key');
  });

  it('returns nothing for an empty FusionAuth', async () => {
    stubFetch(() => Response.json({ total: 0 }));
    await expect(listUsers('http://fusionauth:9011', 'k')).resolves.toEqual([]);
  });

  it('fails with FusionAuth’s answer when the API key is wrong', async () => {
    stubFetch(() => new Response('', { status: 401 }));
    await expect(listUsers('http://fusionauth:9011', 'k')).rejects.toThrow(
      'user search: FusionAuth answered 401',
    );
  });
});

describe('waitForKickstart', () => {
  const fast = { timeoutMs: 50, intervalMs: 1 };

  it('waits until the application exists', async () => {
    let calls = 0;
    const fetch = stubFetch(() => {
      calls += 1;
      return calls < 3 ? new Response('', { status: 401 }) : Response.json({ application: {} });
    });
    await waitForKickstart('http://fusionauth:9011', 'k', 'app-id', {
      timeoutMs: 5_000,
      intervalMs: 1,
    });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[0]?.[0]).toBe('http://fusionauth:9011/api/application/app-id');
  });

  it('gives up with the last answer', async () => {
    stubFetch(() => new Response('', { status: 401 }));
    await expect(waitForKickstart('http://fusionauth:9011', 'k', 'app-id', fast)).rejects.toThrow(
      /did not finish Kickstart within 0.05 s: read application: FusionAuth answered 401/,
    );
  });
});
