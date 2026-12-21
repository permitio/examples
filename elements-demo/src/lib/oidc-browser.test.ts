import { describe, expect, it } from 'vitest';
import {
  completeSignIn,
  readSession,
  safeReturnTo,
  saveSession,
  signInUrl,
  signOutUrl,
  type BrowserContext,
} from '@/lib/oidc-browser';
import { fakeIdp, memoryStorage } from '@/test/fake-idp';

const ORIGIN = 'http://localhost:3000';

async function setUp(options?: Parameters<typeof fakeIdp>[0]) {
  const idp = await fakeIdp(options);
  const context: BrowserContext = { origin: ORIGIN, storage: memoryStorage(), fetch: idp.fetch };
  const settings = { issuer: idp.issuer, clientId: idp.clientId };
  return { idp, context, settings };
}

describe('the sign-in', () => {
  it('sends the browser to the provider with PKCE, a state and a nonce', async () => {
    const { context, settings } = await setUp();
    const url = new URL(await signInUrl(settings, '/audit-logs?user=oidc', context));
    expect(`${url.origin}${url.pathname}`).toBe('https://idp.test/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'client-1',
      redirect_uri: `${ORIGIN}/auth/callback`,
      response_type: 'code',
      scope: 'openid profile email',
      code_challenge_method: 'S256',
    });
    for (const name of ['code_challenge', 'state', 'nonce']) {
      expect(url.searchParams.get(name)).toMatch(/^[\w-]{20,}$/);
    }
  });

  it('exchanges the code for an ID token, and returns to the page it started on', async () => {
    const { idp, context, settings } = await setUp();
    const callback = idp.authorize(await signInUrl(settings, '/audit-logs?user=oidc', context));
    const { idToken, returnTo } = await completeSignIn(settings, callback, context);
    expect(returnTo).toBe('/audit-logs?user=oidc');
    saveSession(context, idToken);
    expect(readSession(context)?.user).toBe('user-1');
  });

  it('works with a local provider on plain HTTP', async () => {
    const { idp, context, settings } = await setUp({ issuer: 'http://localhost:8080/realms/demo' });
    const callback = idp.authorize(await signInUrl(settings, '/', context));
    await expect(completeSignIn(settings, callback, context)).resolves.toMatchObject({
      returnTo: '/',
    });
  });

  it('refuses a callback whose state is not the one the sign-in sent', async () => {
    const { idp, context, settings } = await setUp();
    const callback = idp.authorize(await signInUrl(settings, '/', context));
    callback.searchParams.set('state', 'forged');
    await expect(completeSignIn(settings, callback, context)).rejects.toThrow(/state/);
  });

  it('refuses a callback with no sign-in started, or a second use of one', async () => {
    const { idp, context, settings } = await setUp();
    const callback = idp.authorize(await signInUrl(settings, '/', context));
    await completeSignIn(settings, callback, context);
    await expect(completeSignIn(settings, callback, context)).rejects.toThrow(
      'No sign-in was started in this tab',
    );
  });

  it('refuses a provider whose discovery document names another issuer', async () => {
    const { context, settings } = await setUp();
    const impostor = (async () =>
      Response.json({
        issuer: 'https://other.test/',
        authorization_endpoint: 'https://other.test/authorize',
      })) as typeof fetch;
    await expect(signInUrl(settings, '/', { ...context, fetch: impostor })).rejects.toThrow(
      /issuer/,
    );
  });
});

describe('readSession', () => {
  it('is null with no ID token, an expired one, or a value that is not a JWT', async () => {
    const { idp, context } = await setUp();
    expect(readSession(context)).toBeNull();

    saveSession(context, await idp.idToken());
    const later = new Date(Date.now() + 10 * 60 * 1000);
    expect(readSession(context, later)).toBeNull();
    expect(readSession(context)).toBeNull();

    saveSession(context, 'not-a-jwt');
    expect(readSession(context)).toBeNull();
  });
});

describe('signOutUrl', () => {
  it("ends the app's session and returns the provider's logout URL", async () => {
    const { idp, context, settings } = await setUp();
    const idToken = await idp.idToken();
    saveSession(context, idToken);
    const url = new URL((await signOutUrl(settings, context)) ?? '');
    expect(`${url.origin}${url.pathname}`).toBe('https://idp.test/logout');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-1',
      post_logout_redirect_uri: `${ORIGIN}/`,
      id_token_hint: idToken,
    });
    expect(readSession(context)).toBeNull();
  });

  it('is null for a provider with no end_session_endpoint, after ending the session', async () => {
    const { idp, context, settings } = await setUp({ endSession: false });
    saveSession(context, await idp.idToken());
    expect(await signOutUrl(settings, context)).toBeNull();
    expect(readSession(context)).toBeNull();
  });
});

describe('safeReturnTo', () => {
  it('keeps a path on this site and replaces anything else with the home page', () => {
    expect(safeReturnTo('/user-management?user=oidc')).toBe('/user-management?user=oidc');
    expect(safeReturnTo('//evil.test/')).toBe('/');
    expect(safeReturnTo('https://evil.test/')).toBe('/');
    expect(safeReturnTo(undefined)).toBe('/');
  });
});
