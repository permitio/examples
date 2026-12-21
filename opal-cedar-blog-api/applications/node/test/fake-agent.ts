import type { AuthorizationRequest } from '#src/authorization';

/** The policies the real stack loads, as `GET /v1/policies` returns them. */
export const POLICIES = [
  { id: 'admin.cedar', content: 'permit(principal in Role::"admin", action, resource);' },
  { id: 'user.cedar', content: 'permit(principal, action in Action::"get", resource);' },
];

/**
 * A stand-in for the Cedar agent's REST API: the admin may do anything, everyone may get. It
 * records every authorization request it receives.
 */
export function fakeAgent() {
  const requests: AuthorizationRequest[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/v1/policies') return Response.json(POLICIES);
    if (url.pathname !== '/v1/is_authorized') return new Response('not found', { status: 404 });
    const request = JSON.parse(String(init?.body)) as AuthorizationRequest;
    requests.push(request);
    const allowed =
      request.principal === 'User::"admin@blog.app"' || request.action === 'Action::"get"';
    return Response.json({ decision: allowed ? 'Allow' : 'Deny' });
  };
  return { fetchFn, requests };
}
