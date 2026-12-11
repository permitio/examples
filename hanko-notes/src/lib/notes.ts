import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { databasePath } from '@/lib/config';

/** A note as the API returns it. `owner` is the Hanko user ID of the note's author. */
export interface Note {
  id: string;
  owner: string;
  ownerEmail: string | null;
  title: string;
  content: string;
  createdAt: string;
}

/** What a user may set on a note: the rest comes from the server. */
export interface NoteInput {
  title: string;
  content: string;
}

interface NoteRow {
  id: string;
  owner: string;
  owner_email: string | null;
  title: string;
  content: string;
  created_at: string;
}

const MAX_TITLE = 200;
const MAX_CONTENT = 10_000;

let database: DatabaseSync | undefined;

/** The notes database (Node's built-in `node:sqlite`), opened and migrated once per process. */
function getDatabase(): DatabaseSync {
  if (database === undefined) {
    const path = databasePath();
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    database = new DatabaseSync(path);
    database.exec(`CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      owner_email TEXT,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`);
  }
  return database;
}

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    owner: row.owner,
    ownerEmail: row.owner_email,
    title: row.title,
    content: row.content,
    createdAt: row.created_at,
  };
}

/**
 * Reads a title and content from a request body. Returns an error message instead when either is
 * missing, empty or too long.
 */
export function parseNoteInput(body: unknown): NoteInput | string {
  if (typeof body !== 'object' || body === null) return 'Send a JSON object.';
  const { title, content } = body as Record<string, unknown>;
  if (typeof title !== 'string' || title.trim() === '') return 'A title is required.';
  if (typeof content !== 'string' || content.trim() === '') return 'A text is required.';
  if (title.length > MAX_TITLE) return `The title is longer than ${MAX_TITLE} characters.`;
  if (content.length > MAX_CONTENT) return `The text is longer than ${MAX_CONTENT} characters.`;
  return { title: title.trim(), content };
}

/** Every note, newest first. */
export function listNotes(): Note[] {
  const rows = getDatabase()
    .prepare('SELECT * FROM notes ORDER BY created_at DESC, id')
    .all() as unknown as NoteRow[];
  return rows.map(toNote);
}

/** One note, or undefined when there is no note with this ID. */
export function findNote(id: string): Note | undefined {
  const row = getDatabase().prepare('SELECT * FROM notes WHERE id = ?').get(id) as
    | NoteRow
    | undefined;
  return row === undefined ? undefined : toNote(row);
}

/** Stores a new note by `owner` and returns it. */
export function createNote(
  input: NoteInput,
  owner: { id: string; email: string | undefined },
  now = new Date(),
): Note {
  const note: Note = {
    id: randomUUID(),
    owner: owner.id,
    ownerEmail: owner.email ?? null,
    title: input.title,
    content: input.content,
    createdAt: now.toISOString(),
  };
  getDatabase()
    .prepare(
      'INSERT INTO notes (id, owner, owner_email, title, content, created_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(note.id, note.owner, note.ownerEmail, note.title, note.content, note.createdAt);
  return note;
}

/** Changes a note's title and content; the owner never changes. Returns the updated note. */
export function updateNote(note: Note, input: NoteInput): Note {
  getDatabase()
    .prepare('UPDATE notes SET title = ?, content = ? WHERE id = ?')
    .run(input.title, input.content, note.id);
  return { ...note, title: input.title, content: input.content };
}

/** Deletes a note. */
export function deleteNote(id: string): void {
  getDatabase().prepare('DELETE FROM notes WHERE id = ?').run(id);
}
