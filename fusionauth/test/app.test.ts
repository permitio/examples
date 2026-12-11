import type { RequestHandler } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AppDeps, createApp } from '#src/app';
import { challengeFor } from '#src/pkce';
import { type FakeFusionAuth, fakeFusionAuth, FUSIONAUTH } from '#test/fake-fusionauth';
import { apiError, fakePermit } from '#test/fake-permit';

const APP_URL = 'http://localhost:3000';
const WEBHOOK_SECRET = 'test-webhook-secret';

const client: RequestHandler = (_req, res) => {
  res.type('html').send('<div id="root"></div>');
};

function setup(overrides: Partial<AppDeps> = {}) {
  const permit = fakePermit({ 'u-friend': ['friend'], 'u-stranger': ['stranger'] });
  const app = createApp({
    permit: permit.client,
    fusionAuth: FUSIONAUTH,
    appUrl: APP_URL,
    webhookSecret: WEBHOOK_SECRET,
    sessionSecret: 'test-session-secret',
    client,
    contentSecurityPolicy: true,
    ...overrides,
  });
  return { app, permit, agent: request.agent(app) };
}

let fusionAuth: FakeFusionAuth;
beforeEach(() => {
  fusionAuth = fakeFusionAuth();
  vi.stubGlobal('fetch', fusionAuth.fetch);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Runs the whole sign-in through /login and /oauth-callback; returns the authorize URL used. */
async function signIn(agent: ReturnType<typeof request.agent>, user: 'friend' | 'stranger') {
  fusionAuth.signedIn =
    user === 'friend'
      ? { sub: 'u-friend', email: 'demo.friend@permit.io' }
      : { sub: 'u-stranger', email: 'demo.stranger@example.com' };
  const login = await agent.get('/login').expect(302);
  const authorize = new URL(login.headers['location'] ?? '');
  const state = authorize.searchParams.get('state') ?? '';
  await agent
    .get(`/oauth-callback?code=the-code&state=${state}`)
    .expect(302)
    .expect('Location', '/');
  return authorize;
}

describe('GET /login', () => {
  it('sends the browser to FusionAuth with a PKCE challenge and a state', async () => {
    const { agent } = setup();
    const res = await agent.get('/login').expect(302);
    const url = new URL(res.headers['location'] ?? '');
    expect(url.origin + url.pathname).toBe('http://localhost:9011/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: FUSIONAUTH.clientId,
      redirect_uri: 'http://localhost:3000/oauth-callback',
      response_type: 'code',
      scope: 'openid email',
      code_challenge_method: 'S256',
    });
    expect(url.searchParams.get('state')).toMatch(/^[\w-]{22}$/);
    expect(res.headers['set-cookie']?.[0]).toMatch(
      /^fusionauth-example\.sid=.*HttpOnly.*SameSite=Lax/,
    );
  });
});

describe('GET /oauth-callback', () => {
  it('exchanges the code with the verifier the challenge came from, and signs the user in', async () => {
    const { agent } = setup();
    const authorize = await signIn(agent, 'friend');

    const token = fusionAuth.tokenRequests[0];
    expect(token?.get('code')).toBe('the-code');
    expect(token?.get('client_secret')).toBe(FUSIONAUTH.clientSecret);
    expect(token?.get('redirect_uri')).toBe('http://localhost:3000/oauth-callback');
    expect(challengeFor(token?.get('code_verifier') ?? '')).toBe(
      authorize.searchParams.get('code_challenge'),
    );
    // The token exchange goes to FusionAuth's address inside Compose, not the browser's.
    expect(fusionAuth.urls[0]).toBe('http://fusionauth:9011/oauth2/token');

    const me = await agent.get('/user').expect(200);
    expect(me.body).toEqual({ user: { id: 'u-friend', email: 'demo.friend@permit.io' } });
  });

  it('refuses a state that does not match the sign-in', async () => {
    const { agent } = setup();
    await agent.get('/login').expect(302);
    await agent.get('/oauth-callback?code=c&state=forged').expect(400);
    expect(fusionAuth.urls).toEqual([]);
  });

  it('refuses a callback without a sign-in in progress', async () => {
    const { agent } = setup();
    await agent.get('/oauth-callback?code=c&state=s').expect(400, /expired/);
  });

  it('refuses a callback without a code', async () => {
    const { agent } = setup();
    const login = await agent.get('/login');
    const state = new URL(login.headers['location'] ?? '').searchParams.get('state');
    await agent.get(`/oauth-callback?state=${state}`).expect(400, /no authorization code/);
  });

  it('shows the error FusionAuth sent back', async () => {
    const { agent } = setup();
    await agent
      .get('/oauth-callback?error=access_denied')
      .expect(400, 'FusionAuth refused the sign-in: access_denied');
  });

  it.each(['<script>alert(1)</script>', ''])('does not echo an unknown error %j', async (error) => {
    const { agent } = setup();
    await agent
      .get('/oauth-callback')
      .query({ error })
      .expect(400, 'FusionAuth refused the sign-in.');
  });

  it('limits sign-ins from one address', async () => {
    const { agent } = setup();
    for (let i = 0; i < 20; i += 1) await agent.get('/login').expect(302);
    const res = await agent.get('/login').expect(429);
    expect(res.body.message).toMatch(/^Too many sign-ins/);
    await agent.get('/oauth-callback?code=c&state=s').expect(429);
  });

  it('answers 502 when FusionAuth refuses the code', async () => {
    const { agent } = setup();
    fusionAuth.tokenStatus = 400;
    const login = await agent.get('/login');
    const state = new URL(login.headers['location'] ?? '').searchParams.get('state');
    const res = await agent.get(`/oauth-callback?code=c&state=${state}`).expect(502);
    expect(res.body.message).toMatch(/^token exchange: FusionAuth answered 400/);
    await agent.get('/user').expect(200, { user: null });
  });
});

describe('GET /logout', () => {
  it('ends the session and sends the browser to FusionAuth’s logout', async () => {
    const { agent } = setup();
    await signIn(agent, 'friend');
    const res = await agent.get('/logout').expect(302);
    const url = new URL(res.headers['location'] ?? '');
    expect(url.origin + url.pathname).toBe('http://localhost:9011/oauth2/logout');
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe('http://localhost:3000/');
    await agent.get('/user').expect(200, { user: null });
  });
});

describe('GET /permit', () => {
  it.each([
    ['friend', 'view-personal-info', true],
    ['friend', 'view-gpg-key', true],
    ['stranger', 'view-personal-info', true],
    ['stranger', 'view-gpg-key', false],
  ] as const)('%s %s: permitted %s', async (persona, action, permitted) => {
    const { agent } = setup();
    await signIn(agent, persona);
    const res = await agent.get('/permit').query({ action, resource: 'card' }).expect(200);
    expect(res.body.permitted).toBe(permitted);
    expect(res.body.message).toContain(permitted ? ' is PERMITTED' : ' is NOT PERMITTED');
  });

  it('checks the user in the session, whatever user the query names', async () => {
    const { agent, permit } = setup();
    await signIn(agent, 'stranger');
    const res = await agent
      .get('/permit')
      .query({ action: 'view-gpg-key', resource: 'card', user: 'u-friend' })
      .expect(200);
    expect(res.body.permitted).toBe(false);
    expect(permit.check).toHaveBeenCalledWith('u-stranger', 'view-gpg-key', {
      type: 'card',
      tenant: 'FusionAuth',
    });
  });

  it('answers 401 without a session', async () => {
    const { agent, permit } = setup();
    await agent.get('/permit').query({ action: 'view-gpg-key', resource: 'card' }).expect(401);
    expect(permit.check).not.toHaveBeenCalled();
  });

  it.each([
    ['?action=delete&resource=card'],
    ['?action=view-gpg-key&resource=wallet'],
    ['?action=view-gpg-key&action=view-personal-info&resource=card'],
    [''],
  ])('answers 400 to %j', async (query) => {
    const { agent, permit } = setup();
    await signIn(agent, 'friend');
    await agent.get(`/permit${query}`).expect(400);
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('answers 502 when the PDP does not answer', async () => {
    const { agent, permit } = setup();
    await signIn(agent, 'friend');
    permit.check.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const res = await agent.get('/permit').query({ action: 'view-gpg-key', resource: 'card' });
    expect(res.status).toBe(502);
    expect(res.body.message).toBe("Permit's PDP did not answer: connect ECONNREFUSED");
  });
});

describe('GET /gpg-key', () => {
  it('sends the key to a friend', async () => {
    const { agent } = setup();
    await signIn(agent, 'friend');
    const res = await agent.get('/gpg-key').expect(200);
    expect(res.body.gpg).toMatch(/^DEMO-ONLY /);
  });

  it('refuses a stranger', async () => {
    const { agent } = setup();
    await signIn(agent, 'stranger');
    const res = await agent.get('/gpg-key').expect(403);
    expect(res.body.gpg).toBeUndefined();
  });

  it('answers 401 without a session', async () => {
    const { agent } = setup();
    await agent.get('/gpg-key').expect(401);
  });
});

describe('POST /sync-user', () => {
  const event = (user: object, type = 'user.create') => ({ event: { type, user } });
  const auth = `Bearer ${WEBHOOK_SECRET}`;

  it('adds the new user to Permit with the role its email gives it', async () => {
    const { app, permit } = setup();
    const res = await request(app)
      .post('/sync-user')
      .set('Authorization', auth)
      .send(event({ id: 'u-new', email: 'grace@fusionauth.io' }))
      .expect(200);
    expect(res.body).toEqual({ user: 'u-new', role: 'friend' });
    expect(permit.users.sync).toHaveBeenCalledWith({ key: 'u-new', email: 'grace@fusionauth.io' });
    expect(permit.users.assignRole).toHaveBeenCalledWith({
      user: 'u-new',
      role: 'friend',
      tenant: 'FusionAuth',
    });
  });

  it('answers 400 to a body that is not JSON', async () => {
    const { app, permit } = setup();
    await request(app)
      .post('/sync-user')
      .set('Authorization', auth)
      .set('Content-Type', 'application/json')
      .send('{not json')
      .expect(400, { message: 'The app could not read the request body.' });
    expect(permit.users.sync).not.toHaveBeenCalled();
  });

  it.each([[undefined], ['Bearer wrong'], [WEBHOOK_SECRET]])(
    'answers 401 to the Authorization header %s',
    async (header) => {
      const { app, permit } = setup();
      const req = request(app).post('/sync-user');
      if (header !== undefined) req.set('Authorization', header);
      await req.send(event({ id: 'u', email: 'a@permit.io' })).expect(401);
      expect(permit.users.sync).not.toHaveBeenCalled();
    },
  );

  it('ignores other events', async () => {
    const { app, permit } = setup();
    await request(app)
      .post('/sync-user')
      .set('Authorization', auth)
      .send(event({ id: 'u', email: 'a@permit.io' }, 'user.login.success'))
      .expect(200, { ignored: true });
    expect(permit.users.sync).not.toHaveBeenCalled();
  });

  it.each([[{}], [event({ id: 'u' })], [event({ email: 'a@permit.io' })], [{ event: {} }]])(
    'answers 400 to %j',
    async (body) => {
      const { app } = setup();
      await request(app).post('/sync-user').set('Authorization', auth).send(body).expect(400);
    },
  );

  it('answers 500 when Permit fails, so FusionAuth records a failed delivery', async () => {
    const { app, permit } = setup();
    permit.users.sync.mockRejectedValueOnce(apiError(503));
    const res = await request(app)
      .post('/sync-user')
      .set('Authorization', auth)
      .send(event({ id: 'u', email: 'a@permit.io' }))
      .expect(500);
    expect(res.body.message).toMatch(/^Could not sync a@permit\.io to Permit/);
  });
});

describe('the client', () => {
  it('is served with a content security policy', async () => {
    const { app } = setup();
    const res = await request(app).get('/').expect(200);
    expect(res.text).toContain('id="root"');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('has no content security policy in dev mode', async () => {
    const { app } = setup({ contentSecurityPolicy: false });
    const res = await request(app).get('/').expect(200);
    expect(res.headers['content-security-policy']).toBeUndefined();
  });
});
