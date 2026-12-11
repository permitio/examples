'use client';

import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import { useState } from 'react';
import type { NoteInput } from '@/lib/notes';

interface NoteFormProps {
  initial?: NoteInput;
  /** Saves the note and resolves to an error message, or to '' when it was saved. */
  onSave: (input: NoteInput) => Promise<string>;
  onCancel: () => void;
}

/** The form to write a new note or change one. */
export function NoteForm({ initial, onSave, onCancel }: NoteFormProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [content, setContent] = useState(initial?.content ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (title.trim() === '' || content.trim() === '') {
      setError('A title and a text are required.');
      return;
    }
    setSaving(true);
    setError(await onSave({ title, content }));
    setSaving(false);
  };

  return (
    <Paper
      component="form"
      variant="outlined"
      sx={{ p: 2, borderColor: 'primary.main' }}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {error === '' ? null : (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      <TextField
        fullWidth
        label="Title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        sx={{ mb: 2 }}
        required
      />
      <TextField
        fullWidth
        label="Text"
        value={content}
        onChange={(event) => setContent(event.target.value)}
        sx={{ mb: 2 }}
        minRows={3}
        multiline
        required
      />
      <Box sx={{ display: 'flex', gap: 2 }}>
        <Button variant="outlined" sx={{ flex: 1 }} onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="contained" sx={{ flex: 1 }} disabled={saving}>
          Save
        </Button>
      </Box>
    </Paper>
  );
}
