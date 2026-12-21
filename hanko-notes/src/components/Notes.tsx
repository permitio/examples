'use client';

import Add from '@mui/icons-material/Add';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Snackbar from '@mui/material/Snackbar';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { NoteCard } from '@/components/NoteCard';
import { NoteForm } from '@/components/NoteForm';
import type { Note, NoteInput } from '@/lib/notes';

interface NotesProps {
  userId: string;
  initialNotes: Note[];
  initialError: string;
}

/** What the form is open for: nothing, a new note, or the note with this ID. */
type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; id: string };

/** The message of an API error response, or a fallback with its status. */
async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === 'string') return body.message;
  } catch {
    // Not JSON: fall through to the status.
  }
  return `The request failed with status ${response.status}.`;
}

/**
 * The notes board. Every change goes through the API, where Permit decides; a denied change shows
 * the API's message.
 */
export function Notes({ userId, initialNotes, initialError }: NotesProps) {
  const [notes, setNotes] = useState(initialNotes);
  const [editing, setEditing] = useState<Editing>({ kind: 'none' });
  const [error, setError] = useState(initialError);

  const refresh = async () => {
    const response = await fetch('/api/notes');
    if (!response.ok) {
      setError(await errorMessage(response));
      return;
    }
    setNotes((await response.json()) as Note[]);
  };

  const save = async (input: NoteInput, id?: string): Promise<string> => {
    const response = await fetch(id === undefined ? '/api/notes' : `/api/notes/${id}`, {
      method: id === undefined ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!response.ok) return errorMessage(response);
    setEditing({ kind: 'none' });
    await refresh();
    return '';
  };

  const remove = async (note: Note) => {
    const response = await fetch(`/api/notes/${note.id}`, { method: 'DELETE' });
    if (!response.ok) {
      setError(await errorMessage(response));
      return;
    }
    await refresh();
  };

  const cancel = () => setEditing({ kind: 'none' });
  const empty = notes.length === 0 && editing.kind !== 'new';

  return (
    <Container maxWidth="xl" sx={{ py: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 600 }}>
          Notes
        </Typography>
        <Button
          variant="contained"
          startIcon={<Add />}
          onClick={() => setEditing({ kind: 'new' })}
          disabled={editing.kind === 'new'}
        >
          New note
        </Button>
      </Box>
      {empty ? (
        <Box sx={{ textAlign: 'center', py: 8 }}>
          <Typography variant="h6" sx={{ mb: 2 }}>
            No notes yet
          </Typography>
          <Button variant="outlined" onClick={() => setEditing({ kind: 'new' })}>
            Write the first one
          </Button>
        </Box>
      ) : (
        <Box
          sx={{
            display: 'grid',
            gap: 2,
            gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
            alignItems: 'start',
          }}
        >
          {editing.kind === 'new' ? (
            <NoteForm onSave={(input) => save(input)} onCancel={cancel} />
          ) : null}
          {notes.map((note) =>
            editing.kind === 'edit' && editing.id === note.id ? (
              <NoteForm
                key={note.id}
                initial={note}
                onSave={(input) => save(input, note.id)}
                onCancel={cancel}
              />
            ) : (
              <NoteCard
                key={note.id}
                note={note}
                mine={note.owner === userId}
                onEdit={() => setEditing({ kind: 'edit', id: note.id })}
                onDelete={() => void remove(note)}
              />
            ),
          )}
        </Box>
      )}
      <Snackbar
        open={error !== ''}
        autoHideDuration={6000}
        onClose={() => setError('')}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          onClose={() => setError('')}
          severity="error"
          variant="filled"
          sx={{ width: '100%' }}
        >
          {error}
        </Alert>
      </Snackbar>
    </Container>
  );
}
