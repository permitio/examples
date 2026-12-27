import { z } from 'zod';
import { signingKeyPath } from '@/lib/env';
import { badRequest, describeError, json, readJson } from '@/lib/http';
import { readSigningKey, signUserJwt } from '@/lib/jwt';
import { findPersona } from '@/lib/personas';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

const body = z.object({ user: z.string() });

/**
 * Signs a JWT for one of the demo users. It stands in for your identity provider: in your app, the
 * signed-in user's JWT comes from your sign-in flow, and no route mints one on request.
 */
export async function POST(request: Request): Promise<Response> {
  const parsed = body.safeParse(await readJson(request));
  if (!parsed.success) return badRequest('Send {"user": "<demo user key>"}');
  const persona = findPersona(parsed.data.user);
  if (persona === undefined) return badRequest(`${parsed.data.user} is not a demo user`);
  try {
    const signedInAt = new Date(Date.now() - (persona.hasExpiredJwt ? TWO_HOURS_MS : 0));
    const token = await signUserJwt(readSigningKey(signingKeyPath()), persona.key, signedInAt);
    return json({ token });
  } catch (error) {
    console.error(`[api/auth/jwt] Could not sign the JWT: ${describeError(error)}`);
    return json({ error: 'Could not sign the JWT. Check that setup ran.' }, 500);
  }
}
