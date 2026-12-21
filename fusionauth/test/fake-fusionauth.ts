import { vi } from 'vitest';
import type { FusionAuthConfig } from '#src/config';

export const FUSIONAUTH: FusionAuthConfig = {
  url: 'http://localhost:9011',
  internalUrl: 'http://fusionauth:9011',
  clientId: 'c8a3f2a4-5d0e-4a8e-9a4c-6f1b2e7d9c01',
  clientSecret: 'test-client-secret',
};

export type FakeFusionAuth = ReturnType<typeof fakeFusionAuth>;

/**
 * A `fetch` that answers like FusionAuth's token and user info endpoints, and records each call.
 * Any other URL fails the test.
 */
export function fakeFusionAuth() {
  const state = {
    signedIn: { sub: 'u-friend', email: 'demo.friend@permit.io' },
    tokenStatus: 200,
    urls: [] as string[],
    tokenRequests: [] as URLSearchParams[],
    fetch: vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      state.urls.push(url);
      if (url === `${FUSIONAUTH.internalUrl}/oauth2/token`) {
        state.tokenRequests.push(new URLSearchParams(String(init?.body)));
        if (state.tokenStatus !== 200)
          return Response.json({ error: 'invalid_grant' }, { status: state.tokenStatus });
        return Response.json({ access_token: 'access-token', token_type: 'Bearer' });
      }
      if (url === `${FUSIONAUTH.internalUrl}/oauth2/userinfo`) {
        const headers = new Headers(init?.headers);
        if (headers.get('authorization') !== 'Bearer access-token')
          return new Response('', { status: 401 });
        return Response.json(state.signedIn);
      }
      throw new Error(`unexpected fetch ${url}`);
    }),
  };
  return state;
}
