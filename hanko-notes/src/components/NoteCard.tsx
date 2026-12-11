'use client';

import Delete from '@mui/icons-material/Delete';
import Edit from '@mui/icons-material/Edit';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { useSyncExternalStore } from 'react';
import type { Note } from '@/lib/notes';

interface NoteCardProps {
  note: Note;
  mine: boolean;
  onEdit: () => void;
  onDelete: () => void;
}

const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });

const subscribeNever = () => () => {};

/**
 * False on the server and while hydrating, true afterwards. The date is formatted only in the
 * browser, so it shows in the reader's time zone, not the server's.
 */
function useInBrowser(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}

/**
 * One note. Edit and delete are offered on every note: Permit decides whether they go through, and
 * a denied action shows Permit's answer.
 */
export function NoteCard({ note, mine, onEdit, onDelete }: NoteCardProps) {
  const inBrowser = useInBrowser();
  return (
    <Paper variant="outlined" sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <Typography variant="h6" component="h2" sx={{ wordBreak: 'break-word' }}>
          {note.title}
        </Typography>
        <Box sx={{ display: 'flex', flexShrink: 0 }}>
          <Tooltip title="Edit">
            <IconButton aria-label={`Edit ${note.title}`} onClick={onEdit}>
              <Edit fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title="Delete">
            <IconButton aria-label={`Delete ${note.title}`} onClick={onDelete}>
              <Delete fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      </Box>
      <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {note.content}
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 'auto' }}>
        <Chip
          size="small"
          label={mine ? 'You' : (note.ownerEmail ?? 'Another user')}
          color={mine ? 'primary' : 'default'}
          variant={mine ? 'filled' : 'outlined'}
        />
        <Typography
          variant="caption"
          color="text.secondary"
          component="time"
          dateTime={note.createdAt}
        >
          {inBrowser ? dateFormat.format(new Date(note.createdAt)) : null}
        </Typography>
      </Box>
    </Paper>
  );
}
