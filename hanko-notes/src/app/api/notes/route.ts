import { NextResponse, type NextRequest } from 'next/server';
import { authorize, deniedResponse, errorResponse, readJson, requireUser } from '@/lib/api';
import { createNote, listNotes, parseNoteInput } from '@/lib/notes';

/** Lists every note. Needs `get` on notes. */
export async function GET(request: NextRequest) {
  const auth = await requireUser(request);
  if ('response' in auth) return auth.response;
  const denied = await authorize(auth.user, 'get');
  if (denied !== undefined) return deniedResponse(denied);
  return NextResponse.json(listNotes());
}

/**
 * Creates a note owned by the signed-in user. Needs `post` on a note whose owner is that user. The
 * owner comes from the session, never from the request body.
 */
export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if ('response' in auth) return auth.response;
  const input = parseNoteInput(await readJson(request));
  if (typeof input === 'string') return errorResponse(400, 'BadRequest', input);
  const denied = await authorize(auth.user, 'post', { owner: auth.user.id });
  if (denied !== undefined) return deniedResponse(denied);
  return NextResponse.json(createNote(input, auth.user), { status: 201 });
}
