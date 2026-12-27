import { elementsLogin, tenantOf } from '@/lib/elements-server';
import { badRequest, json } from '@/lib/http';
import { bearerToken } from '@/lib/oidc-server';

/**
 * The private browser login. The Elements SDK posts the tenant with the user's JWT, and gives the
 * token it reads from `url` to the element's iframe. A refused login has no token: the error status
 * makes `permit.elements.login()` reject.
 */
export async function POST(request: Request): Promise<Response> {
  const tenant = await tenantOf(request);
  if (tenant === undefined) return badRequest('Send {"tenant": "<key>"}');
  const login = await elementsLogin(bearerToken(request), tenant);
  if (login instanceof Response) return login;
  if (!login.element_bearer_token) {
    return json({ error: login.error ?? 'Permit gave no token for the element' }, 403);
  }
  return json({ url: login.element_bearer_token });
}
