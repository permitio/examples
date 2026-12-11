import { NextResponse, type NextRequest } from 'next/server';
import { ConfigError } from '@/lib/config';
import { type HankoUser, SESSION_COOKIE, verifySessionToken } from '@/lib/hanko';
import type { Note } from '@/lib/notes';
import { describePermitError, getPermit } from '@/lib/permit';
import { NOTES, TENANT } from '@/lib/policy-keys';

/** The actions on notes: the lowercase HTTP method of the request. */
export type NoteAction = 'get' | 'post' | 'put' | 'delete';

/** A JSON error response with an `error` code and a `message` the UI shows as is. */
export function errorResponse(status: number, error: string, message: string): NextResponse {
  return NextResponse.json({ error, message }, { status });
}

/**
 * The signed-in user, from the Hanko session cookie, or the response to send instead: 401 without a
 * valid session, 503 when Hanko's signing keys can't be fetched.
 */
export async function requireUser(
  request: NextRequest,
): Promise<{ user: HankoUser } | { response: NextResponse }> {
  try {
    const user = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
    if (user !== null) return { user };
    return { response: errorResponse(401, 'Unauthenticated', 'Sign in with Hanko first.') };
  } catch (error) {
    console.error('Could not verify the Hanko session:', error);
    return {
      response: errorResponse(
        503,
        'HankoUnavailable',
        'Could not reach Hanko to verify your session. Check HANKO_API_URL.',
      ),
    };
  }
}

/** Why a request may not go ahead: the status and the body to answer with. */
export interface Denial {
  status: 403 | 503;
  error: string;
  message: string;
}

/**
 * Asks the PDP whether `user` may do `action` on notes. For a single note, the PDP gets its key and
 * its `owner` attribute, which the "Owned Notes" resource set compares with the user's key. Returns
 * undefined when the action is allowed, and a 403 denial when it isn't, or a 503 one when the PDP
 * fails or PERMIT_API_KEY is not set.
 */
export async function authorize(
  user: HankoUser,
  action: NoteAction,
  note?: Pick<Note, 'owner'> & { id?: string },
): Promise<Denial | undefined> {
  const resource = {
    type: NOTES,
    tenant: TENANT,
    ...(note?.id === undefined ? {} : { key: note.id }),
    ...(note === undefined ? {} : { attributes: { owner: note.owner } }),
  };
  let allowed: boolean;
  try {
    // Permit check: the PDP evaluates the roles (RBAC) and the Owned Notes rule (ABAC).
    allowed = await getPermit().check(user.id, action, resource);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      return { status: 503, error: 'ConfigError', message: error.message };
    }
    console.error(`Permit check ${action} ${NOTES} failed:`, describePermitError(error));
    return {
      status: 503,
      error: 'PdpUnavailable',
      message: 'The permission check failed. Is the PDP up?',
    };
  }
  if (allowed) return undefined;
  return {
    status: 403,
    error: 'Forbidden',
    message: 'You are not allowed to access this resource.',
  };
}

/** The response for a denial from `authorize`. */
export function deniedResponse(denial: Denial): NextResponse {
  return errorResponse(denial.status, denial.error, denial.message);
}

/** The JSON body of a request, or undefined when it is not valid JSON. */
export async function readJson(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
