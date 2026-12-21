import { NextResponse, type NextRequest } from 'next/server';
import { authorize, deniedResponse, errorResponse, readJson, requireUser } from '@/lib/api';
import { deleteNote, findNote, parseNoteInput, updateNote } from '@/lib/notes';

interface Context {
  params: Promise<{ id: string }>;
}

function notFound(id: string) {
  return errorResponse(404, 'NotFound', `There is no note ${id}.`);
}

/**
 * Changes a note's title and text. Needs `put` on the stored note: admins may change any note,
 * users only their own (the Owned Notes rule matches the stored owner, not the request body).
 */
export async function PUT(request: NextRequest, { params }: Context) {
  const auth = await requireUser(request);
  if ('response' in auth) return auth.response;
  const { id } = await params;
  const note = findNote(id);
  if (note === undefined) return notFound(id);
  const input = parseNoteInput(await readJson(request));
  if (typeof input === 'string') return errorResponse(400, 'BadRequest', input);
  const denied = await authorize(auth.user, 'put', note);
  if (denied !== undefined) return deniedResponse(denied);
  return NextResponse.json(updateNote(note, input));
}

/** Deletes a note. Needs `delete` on the stored note, like PUT. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const auth = await requireUser(request);
  if ('response' in auth) return auth.response;
  const { id } = await params;
  const note = findNote(id);
  if (note === undefined) return notFound(id);
  const denied = await authorize(auth.user, 'delete', note);
  if (denied !== undefined) return deniedResponse(denied);
  deleteNote(id);
  return new NextResponse(null, { status: 204 });
}
