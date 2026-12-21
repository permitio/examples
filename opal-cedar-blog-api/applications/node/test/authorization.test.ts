import { describe, expect, it } from 'vitest';
import { AgentError, buildAuthorizationRequest, entityUid, isAuthorized } from '#src/authorization';

const AGENT = 'http://agent.test:8180';

const answer =
  (response: Response): typeof fetch =>
  async () =>
    response;

describe('entityUid', () => {
  it('writes the id as a quoted Cedar string', () => {
    expect(entityUid('User', 'writer@blog.app')).toBe('User::"writer@blog.app"');
  });

  it('escapes quotes and backslashes so they stay inside the id', () => {
    expect(entityUid('User', 'a"b\\c')).toBe('User::"a\\"b\\\\c"');
  });
});

describe('buildAuthorizationRequest', () => {
  it('maps the user, method, first path segment and body to a Cedar request', () => {
    expect(
      buildAuthorizationRequest('writer@blog.app', 'POST', '/article/2', { published: true }),
    ).toEqual({
      principal: 'User::"writer@blog.app"',
      action: 'Action::"post"',
      resource: 'ResourceType::"article"',
      context: { published: true },
    });
  });

  it.each([undefined, null, 'text', 42, [1, 2]])('uses an empty context for a %j body', (body) => {
    expect(buildAuthorizationRequest('u', 'GET', '/article', body).context).toEqual({});
  });

  it('uses an empty resource type for the root path', () => {
    expect(buildAuthorizationRequest('u', 'GET', '/', undefined).resource).toBe('ResourceType::""');
  });
});

describe('isAuthorized', () => {
  const request = buildAuthorizationRequest('writer@blog.app', 'DELETE', '/article/2', {});

  it.each(['Allow', 'Deny'] as const)('returns the agent decision %s', async (decision) => {
    const fetchFn = answer(Response.json({ decision, diagnostics: { reason: [], errors: [] } }));
    await expect(isAuthorized(AGENT, request, fetchFn)).resolves.toBe(decision);
  });

  it('posts the request as JSON to /v1/is_authorized', async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined;
    const fetchFn: typeof fetch = async (input, init) => {
      seen = { url: String(input), init };
      return Response.json({ decision: 'Deny' });
    };
    await isAuthorized(AGENT, request, fetchFn);
    expect(seen?.url).toBe(`${AGENT}/v1/is_authorized`);
    expect(seen?.init?.method).toBe('POST');
    expect(JSON.parse(String(seen?.init?.body))).toEqual(request);
  });

  it('throws AgentError when the agent is unreachable', async () => {
    const fetchFn: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(isAuthorized(AGENT, request, fetchFn)).rejects.toThrow(
      new AgentError(`Cedar agent at ${AGENT} is unreachable: TypeError: fetch failed`),
    );
  });

  it('throws AgentError on an error status', async () => {
    const fetchFn = answer(new Response('invalid token', { status: 400 }));
    await expect(isAuthorized(AGENT, request, fetchFn)).rejects.toThrow(
      'Cedar agent answered 400: invalid token',
    );
  });

  it('throws AgentError on a body that is not JSON', async () => {
    const fetchFn = answer(new Response('<html>'));
    await expect(isAuthorized(AGENT, request, fetchFn)).rejects.toThrow('invalid JSON');
  });

  it('throws AgentError when the answer has no decision', async () => {
    const fetchFn = answer(Response.json({ decision: 'Maybe' }));
    await expect(isAuthorized(AGENT, request, fetchFn)).rejects.toThrow('without a decision');
  });
});
