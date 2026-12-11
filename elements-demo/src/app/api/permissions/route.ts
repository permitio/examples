import { badRequest, describeError, json } from '@/lib/http';
import { documentPermissions } from '@/lib/permit';
import { findPersona } from '@/lib/personas';

/** What a demo user may do to a document, as the local PDP decides it now. */
export async function GET(request: Request): Promise<Response> {
  const user = new URL(request.url).searchParams.get('user') ?? '';
  if (findPersona(user) === undefined) return badRequest(`${user} is not a demo user`);
  try {
    return json({ user, permissions: await documentPermissions(user) });
  } catch (error) {
    console.error(`[api/permissions] The PDP did not answer: ${describeError(error)}`);
    return json({ error: 'The PDP did not answer' }, 502);
  }
}
