import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, REQUESTS_PER_MINUTE } from '#src/app';
import { fakeAgent, POLICIES } from '#test/fake-agent';

const AGENT = 'http://agent.test:8180';

function setup() {
  const agent = fakeAgent();
  return { app: createApp({ agentUrl: AGENT, fetchFn: agent.fetchFn }), ...agent };
}

const unreachable: typeof fetch = async () => {
  throw new TypeError('fetch failed');
};

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  consoleError.mockRestore();
});

describe('protected routes', () => {
  it.each([
    ['get', '/article', 200, ['article1', 'article2', 'article3']],
    ['post', '/article/2', 200, 'Article created'],
    ['put', '/article/2', 200, 'Article updated'],
    ['delete', '/article/2', 200, 'Article deleted'],
  ] as const)('%s %s runs the route when the agent allows', async (method, path, status, body) => {
    const res = await request(setup().app)[method](path).set('user', 'admin@blog.app');
    expect(res.status).toBe(status);
    expect(typeof body === 'string' ? res.text : res.body).toEqual(body);
  });

  it('answers 403 without running the route when the agent denies', async () => {
    const res = await request(setup().app).delete('/article/2').set('user', 'writer@blog.app');
    expect(res.status).toBe(403);
    expect(res.text).toBe('Access Denied');
  });

  it('sends the JSON body as the Cedar context', async () => {
    const { app, requests } = setup();
    await request(app).post('/article/2').set('user', 'writer@blog.app').send({ published: true });
    expect(requests).toEqual([
      {
        principal: 'User::"writer@blog.app"',
        action: 'Action::"post"',
        resource: 'ResourceType::"article"',
        context: { published: true },
      },
    ]);
  });

  it('answers 401 and asks nothing without a user header', async () => {
    const { app, requests } = setup();
    const res = await request(app).get('/article');
    expect(res.status).toBe(401);
    expect(res.text).toBe('Missing user header');
    expect(requests).toEqual([]);
  });

  it('answers 503 when the agent is unreachable, and logs why', async () => {
    const app = createApp({ agentUrl: AGENT, fetchFn: unreachable });
    const res = await request(app).get('/article').set('user', 'admin@blog.app');
    expect(res.status).toBe(503);
    expect(res.text).toBe('Authorization service unavailable');
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('unreachable'));
  });

  it('answers 400 for a malformed JSON body without asking the agent', async () => {
    const { app, requests } = setup();
    const res = await request(app)
      .post('/article/2')
      .set('user', 'admin@blog.app')
      .set('Content-Type', 'application/json')
      .send('{"published":');
    expect(res.status).toBe(400);
    expect(requests).toEqual([]);
  });
});

describe('GET /policies', () => {
  it('lists the policies loaded in the agent', async () => {
    const res = await request(setup().app).get('/policies');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(POLICIES);
  });

  it('answers 503 when the agent is unreachable', async () => {
    const app = createApp({ agentUrl: AGENT, fetchFn: unreachable });
    expect((await request(app).get('/policies')).status).toBe(503);
  });

  it('answers 503 when the agent answers an error', async () => {
    const fetchFn: typeof fetch = async () => new Response('boom', { status: 500 });
    const app = createApp({ agentUrl: AGENT, fetchFn });
    expect((await request(app).get('/policies')).status).toBe(503);
  });
});

describe('GET /', () => {
  it('serves the page with a policy that lets it reach only itself', async () => {
    const res = await request(setup().app).get('/');
    expect(res.status).toBe(200);
    expect(res.type).toBe('text/html');
    expect(res.text).toContain('<script type="module" src="/app.js">');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it.each(['/app.js', '/style.css'])('serves %s', async (path) => {
    expect((await request(setup().app).get(path)).status).toBe(200);
  });
});

describe('rate limiting', () => {
  it('answers 429 once a client passes the limit, before asking the agent', async () => {
    const { app, requests } = setup();
    for (let i = 0; i < REQUESTS_PER_MINUTE; i++) {
      await request(app).get('/article').set('user', 'user@blog.app');
    }
    const res = await request(app).get('/article').set('user', 'user@blog.app');
    expect(res.status).toBe(429);
    expect(requests).toHaveLength(REQUESTS_PER_MINUTE);
  });
});
