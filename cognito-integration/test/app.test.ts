import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '#src/app';
import { fakePermit } from '#test/fake-permit';
import { accessToken, CLIENT_ID, EMAIL, idToken, SUB, testVerifiers } from '#test/tokens';

const DOMAIN = 'https://example-app.auth.us-east-1.amazoncognito.com';

function setup(initialRoles: Record<string, string[]> = {}) {
  const fake = fakePermit(initialRoles);
  const app = createApp({
    verifiers: testVerifiers(),
    permit: fake.permit,
    cognito: { domain: DOMAIN, clientId: CLIENT_ID },
  });
  return { app, ...fake };
}

const bearer = (token: string) => `Bearer ${token}`;

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  consoleError.mockRestore();
});

describe('GET /', () => {
  it('serves the page with a policy that lets it reach only itself and Cognito', async () => {
    const res = await request(setup().app).get('/');
    expect(res.status).toBe(200);
    expect(res.type).toBe('text/html');
    expect(res.text).toContain('<script type="module" src="/app.js">');
    expect(res.headers['content-security-policy']).toContain(`connect-src 'self' ${DOMAIN};`);
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('declares an inline icon the policy allows, so the browser never requests /favicon.ico', async () => {
    const res = await request(setup().app).get('/');
    expect(res.text).toContain('<link rel="icon" href="data:," />');
    expect(res.headers['content-security-policy']).toContain("img-src 'self' data:;");
  });

  it.each(['/app.js', '/pkce.js', '/style.css'])('serves %s', async (path) => {
    const res = await request(setup().app).get(path);
    expect(res.status).toBe(200);
  });
});

describe('GET /api/config', () => {
  it("gives the page the user pool's domain and the app client ID", async () => {
    const res = await request(setup().app).get('/api/config');
    expect(res.body).toEqual({ cognitoDomain: DOMAIN, clientId: CLIENT_ID });
  });
});

describe('POST /api/sync', () => {
  it('creates the user in Permit, keyed by sub, with its email and the viewer role', async () => {
    const { app, permit, users } = setup();
    const res = await request(app).post('/api/sync').set('Authorization', bearer(idToken()));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ key: SUB, email: EMAIL, created: true, roles: ['viewer'] });
    expect(users.get(SUB)).toEqual({ key: SUB, email: EMAIL });
    expect(permit.api.users.assignRole).toHaveBeenCalledWith({
      user: SUB,
      role: 'viewer',
      tenant: 'default',
    });
  });

  it('keeps the roles a user already has in Permit', async () => {
    const { app, permit } = setup({ [SUB]: ['admin'] });
    const res = await request(app).post('/api/sync').set('Authorization', bearer(idToken()));
    expect(res.body).toMatchObject({ created: true, roles: ['admin'] });
    expect(permit.api.users.assignRole).not.toHaveBeenCalled();
  });

  it('reports an update the second time', async () => {
    const { app } = setup();
    await request(app).post('/api/sync').set('Authorization', bearer(idToken()));
    const res = await request(app).post('/api/sync').set('Authorization', bearer(idToken()));
    expect(res.body).toMatchObject({ created: false, roles: ['viewer'] });
  });

  it('syncs a user without an email claim by its key alone', async () => {
    const { app, users } = setup();
    const token = idToken({ email: undefined });
    const res = await request(app).post('/api/sync').set('Authorization', bearer(token));
    expect(res.status).toBe(200);
    expect(users.get(SUB)).toEqual({ key: SUB });
  });

  it('refuses an access token: only the ID token carries the email', async () => {
    const { app, permit } = setup();
    const res = await request(app).post('/api/sync').set('Authorization', bearer(accessToken()));
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/not valid/);
    expect(permit.api.users.sync).not.toHaveBeenCalled();
  });

  it('answers 502 without leaking the stack when Permit fails', async () => {
    const { app, permit } = setup();
    permit.api.users.sync.mockRejectedValueOnce(
      new Error('connect ECONNREFUSED\n  127.0.0.1:8000'),
    );
    const res = await request(app).post('/api/sync').set('Authorization', bearer(idToken()));
    expect(res.status).toBe(502);
    expect(res.body).toEqual({
      error: 'Could not sync the user to Permit: connect ECONNREFUSED 127.0.0.1:8000',
    });
  });
});

describe('GET /api/permissions', () => {
  it.each([
    ['viewer', { say: false, wave: true }],
    ['admin', { say: true, wave: true }],
  ])('lists what a %s may do, in one bulk check', async (role, allowed) => {
    const { app, permit } = setup({ [SUB]: [role] });
    const res = await request(app)
      .get('/api/permissions')
      .set('Authorization', bearer(accessToken()));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: SUB, allowed });
    expect(permit.bulkCheck).toHaveBeenCalledWith([
      { user: SUB, action: 'say', resource: 'hello' },
      { user: SUB, action: 'wave', resource: 'hello' },
    ]);
  });

  it('allows nothing to a user with no role', async () => {
    const res = await request(setup().app)
      .get('/api/permissions')
      .set('Authorization', bearer(accessToken()));
    expect(res.body.allowed).toEqual({ say: false, wave: false });
  });

  it('answers 502 when the PDP gives fewer answers than checks', async () => {
    const { app, permit } = setup();
    permit.bulkCheck.mockResolvedValueOnce([true]);
    const res = await request(app)
      .get('/api/permissions')
      .set('Authorization', bearer(accessToken()));
    expect(res.status).toBe(502);
    expect(res.body.error).toContain('got 1 answers');
  });
});

describe('POST /api/hello/:action', () => {
  it.each([
    ['admin', 'say', 200],
    ['admin', 'wave', 200],
    ['viewer', 'say', 403],
    ['viewer', 'wave', 200],
  ])('lets a %s %s hello: %i', async (role, action, status) => {
    const { app, permit } = setup({ [SUB]: [role] });
    const res = await request(app)
      .post(`/api/hello/${action}`)
      .set('Authorization', bearer(accessToken()));
    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({ action, allowed: status === 200 });
    expect(permit.check).toHaveBeenCalledWith(SUB, action, 'hello');
  });

  it('says why a denied action was denied', async () => {
    const res = await request(setup({ [SUB]: ['viewer'] }).app)
      .post('/api/hello/say')
      .set('Authorization', bearer(accessToken()));
    expect(res.body.error).toBe('Not permitted to say hello');
  });

  it('answers 404 for an action the policy does not have, without asking Permit', async () => {
    const { app, permit } = setup({ [SUB]: ['admin'] });
    const res = await request(app)
      .post('/api/hello/shout')
      .set('Authorization', bearer(accessToken()));
    expect(res.status).toBe(404);
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('answers 502 when the PDP is unreachable', async () => {
    const { app, permit } = setup({ [SUB]: ['admin'] });
    permit.check.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:7766'));
    const res = await request(app)
      .post('/api/hello/say')
      .set('Authorization', bearer(accessToken()));
    expect(res.status).toBe(502);
    expect(res.body.error).toBe("Permit's PDP did not answer: connect ECONNREFUSED 127.0.0.1:7766");
    expect(consoleError).toHaveBeenCalled();
  });
});

describe('token checks on the protected routes', () => {
  const routes = [
    ['get', '/api/permissions', accessToken],
    ['post', '/api/hello/wave', accessToken],
    ['post', '/api/sync', idToken],
  ] as const;

  it.each(routes)('%s %s answers 401 without an Authorization header', async (method, path) => {
    const { app, permit } = setup({ [SUB]: ['admin'] });
    const res = await request(app)[method](path);
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/Authorization: Bearer/);
    expect(permit.check).not.toHaveBeenCalled();
    expect(permit.bulkCheck).not.toHaveBeenCalled();
  });

  it.each(routes)('%s %s answers 401 for a non-Bearer header', async (method, path, token) => {
    const res = await request(setup().app)[method](path).set('Authorization', `Basic ${token()}`);
    expect(res.status).toBe(401);
  });

  it.each(routes)('%s %s answers 401 for an expired token', async (method, path, token) => {
    const expired = token({ exp: Math.floor(Date.now() / 1000) - 60 });
    const res = await request(setup().app)[method](path).set('Authorization', bearer(expired));
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/expired/i);
  });

  it.each(routes)('%s %s answers 401 for a forged signature', async (method, path, token) => {
    const forged = token({}, { forged: true });
    const res = await request(setup().app)[method](path).set('Authorization', bearer(forged));
    expect(res.status).toBe(401);
  });

  it.each(routes)('%s %s answers 401 for another app client', async (method, path, token) => {
    const other = token({ client_id: 'other-client', aud: 'other-client' });
    const res = await request(setup().app)[method](path).set('Authorization', bearer(other));
    expect(res.status).toBe(401);
  });

  it.each(routes)('%s %s answers 401 for another user pool', async (method, path, token) => {
    const iss = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Other';
    const res = await request(setup().app)
      [method](path)
      .set('Authorization', bearer(token({ iss })));
    expect(res.status).toBe(401);
  });

  it.each(routes)('%s %s answers 401 for the other kind of token', async (method, path, token) => {
    const other = token === accessToken ? idToken() : accessToken();
    const res = await request(setup().app)[method](path).set('Authorization', bearer(other));
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/Token use not allowed/);
  });

  it.each(routes)('%s %s answers 401 for a token that is not a JWT', async (method, path) => {
    const res = await request(setup().app)[method](path).set('Authorization', 'Bearer not-a-jwt');
    expect(res.status).toBe(401);
  });
});

describe('rate limiting', () => {
  it('answers 429 once a client passes 300 requests a minute, before asking Permit', async () => {
    const { app } = setup();
    const agent = request.agent(app);
    for (let i = 0; i < 300; i++) {
      await agent.get('/api/config').expect(200);
    }
    const res = await agent.post('/api/hello/say').set('Authorization', bearer(accessToken()));
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: 'Too many requests' });
  });
});
